import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { DatabaseReadinessProbe } from '../../src/shared/health/database-readiness.js';

function createDeferred() {
  let resolve: (value: boolean) => void = () => {
    throw new Error('Deferred promise was not initialized');
  };

  let reject: (error: Error) => void = () => {
    throw new Error('Deferred promise was not initialized');
  };

  const promise = new Promise<boolean>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });

  return {
    promise,
    resolve,
    reject,
  };
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('Database readiness probe', () => {
  it('reports readiness when PostgreSQL is reachable', async () => {
    const ping = vi.fn(() => Promise.resolve(true));

    const probe = new DatabaseReadinessProbe({ ping });

    await expect(probe.check()).resolves.toBe(true);

    expect(ping).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('reports not ready when the database returns false', async () => {
    const ping = vi.fn(() => Promise.resolve(false));

    const probe = new DatabaseReadinessProbe({ ping });

    await expect(probe.check()).resolves.toBe(false);

    expect(vi.getTimerCount()).toBe(0);
  });

  it('handles rejected database operations and permits recovery', async () => {
    const ping = vi.fn(() => Promise.resolve(true));

    ping.mockRejectedValueOnce(new Error('Database connection failed'));

    const probe = new DatabaseReadinessProbe({ ping });

    await expect(probe.check()).resolves.toBe(false);
    await expect(probe.check()).resolves.toBe(true);

    expect(ping).toHaveBeenCalledTimes(2);
  });

  it('handles synchronous dependency failures', async () => {
    const ping = vi.fn(() => Promise.resolve(true));

    ping.mockImplementationOnce(() => {
      throw new Error('Synchronous database failure');
    });

    const probe = new DatabaseReadinessProbe({ ping });

    await expect(probe.check()).resolves.toBe(false);
    await expect(probe.check()).resolves.toBe(true);

    expect(ping).toHaveBeenCalledTimes(2);
  });

  it('shares one database operation across concurrent requests', async () => {
    const pending = createDeferred();

    const ping = vi.fn(() => pending.promise);

    const probe = new DatabaseReadinessProbe({ ping });

    const first = probe.check();
    const second = probe.check();
    const third = probe.check();

    expect(first).toBe(second);
    expect(second).toBe(third);

    await vi.advanceTimersByTimeAsync(0);

    expect(ping).toHaveBeenCalledTimes(1);

    pending.resolve(true);

    await expect(Promise.all([first, second, third])).resolves.toEqual([true, true, true]);
  });

  it('retains a timed-out flight until the database operation settles', async () => {
    const pending = createDeferred();

    const ping = vi.fn(() => pending.promise);

    const probe = new DatabaseReadinessProbe({ ping }, 100);

    const first = probe.check();

    await vi.advanceTimersByTimeAsync(100);

    await expect(first).resolves.toBe(false);

    const second = probe.check();

    expect(second).toBe(first);

    await expect(second).resolves.toBe(false);

    expect(ping).toHaveBeenCalledTimes(1);

    pending.resolve(true);

    await vi.advanceTimersByTimeAsync(0);

    ping.mockResolvedValueOnce(true);

    await expect(probe.check()).resolves.toBe(true);

    expect(ping).toHaveBeenCalledTimes(2);
  });

  it('handles a late rejection after the readiness timeout', async () => {
    const pending = createDeferred();

    const ping = vi.fn(() => pending.promise);

    const probe = new DatabaseReadinessProbe({ ping }, 100);

    const first = probe.check();

    await vi.advanceTimersByTimeAsync(100);

    await expect(first).resolves.toBe(false);

    pending.reject(new Error('Late database failure'));

    await vi.advanceTimersByTimeAsync(0);

    ping.mockResolvedValueOnce(true);

    await expect(probe.check()).resolves.toBe(true);

    expect(ping).toHaveBeenCalledTimes(2);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('uses the default readiness timeout of 1500 milliseconds', async () => {
    const pending = createDeferred();

    const ping = vi.fn(() => pending.promise);

    const probe = new DatabaseReadinessProbe({ ping });

    let completed = false;

    const result = probe.check();

    void result.then(() => {
      completed = true;
    });

    await vi.advanceTimersByTimeAsync(1499);

    expect(completed).toBe(false);

    await vi.advanceTimersByTimeAsync(1);

    await expect(result).resolves.toBe(false);

    expect(completed).toBe(true);

    pending.resolve(true);

    await vi.advanceTimersByTimeAsync(0);
  });

  it.each([0, -1, 1.5, 5001, Number.NaN, Number.POSITIVE_INFINITY])(
    'rejects an invalid readiness timeout: %s',
    (timeoutMs) => {
      const ping = vi.fn(() => Promise.resolve(true));

      expect(() => new DatabaseReadinessProbe({ ping }, timeoutMs)).toThrow(
        'Invalid database readiness timeout',
      );
    },
  );
});
