import { describe, expect, it, vi } from 'vitest';

import { AuthAdmission } from '../../src/integrations/auth/auth-admission.js';

function createGate() {
  let release = (): void => {
    throw new Error('Gate is not initialized');
  };

  const promise = new Promise<void>((resolve) => {
    release = () => {
      resolve();
    };
  });

  return {
    promise,
    release,
  };
}

describe('Authentication admission controller', () => {
  it('starts without active operations', () => {
    const admission = new AuthAdmission(16);

    expect(admission.getStats()).toEqual({
      inFlight: 0,
      maxInFlight: 16,
    });
  });

  it('executes an admitted operation', async () => {
    const admission = new AuthAdmission(1);

    await expect(admission.run(() => Promise.resolve('verified'))).resolves.toBe('verified');

    expect(admission.getStats().inFlight).toBe(0);
  });

  it('tracks an active operation until completion', async () => {
    const admission = new AuthAdmission(1);
    const gate = createGate();

    const pending = admission.run(() => gate.promise);

    expect(admission.getStats().inFlight).toBe(1);

    gate.release();
    await pending;

    expect(admission.getStats().inFlight).toBe(0);
  });

  it('rejects excess operations without executing them', async () => {
    const admission = new AuthAdmission(2);
    const gate = createGate();

    const first = admission.run(() => gate.promise);
    const second = admission.run(() => gate.promise);

    const excess = vi.fn(() => Promise.resolve('unexpected'));

    try {
      await expect(admission.run(excess)).rejects.toMatchObject({
        code: 'AUTH_SERVICE_BUSY',
        statusCode: 503,
      });

      expect(excess).not.toHaveBeenCalled();
      expect(admission.getStats().inFlight).toBe(2);
    } finally {
      gate.release();
      await Promise.all([first, second]);
    }

    expect(admission.getStats().inFlight).toBe(0);
  });

  it('accepts new operations after capacity is released', async () => {
    const admission = new AuthAdmission(1);
    const gate = createGate();

    const pending = admission.run(() => gate.promise);

    gate.release();
    await pending;

    await expect(admission.run(() => Promise.resolve('accepted'))).resolves.toBe('accepted');
  });

  it('releases capacity after asynchronous failure', async () => {
    const admission = new AuthAdmission(1);
    const expected = new Error('Authentication failed');

    await expect(admission.run(() => Promise.reject(expected))).rejects.toBe(expected);

    expect(admission.getStats().inFlight).toBe(0);
  });

  it('releases capacity after synchronous failure', async () => {
    const admission = new AuthAdmission(1);
    const expected = new Error('Synchronous failure');

    await expect(
      admission.run(() => {
        throw expected;
      }),
    ).rejects.toBe(expected);

    expect(admission.getStats().inFlight).toBe(0);
  });

  it('keeps separate admission instances isolated', async () => {
    const firstAdmission = new AuthAdmission(1);
    const secondAdmission = new AuthAdmission(1);
    const gate = createGate();

    const pending = firstAdmission.run(() => gate.promise);

    try {
      await expect(secondAdmission.run(() => Promise.resolve('accepted'))).resolves.toBe(
        'accepted',
      );

      expect(firstAdmission.getStats().inFlight).toBe(1);
      expect(secondAdmission.getStats().inFlight).toBe(0);
    } finally {
      gate.release();
      await pending;
    }
  });

  it.each([1, 16, 128])('accepts supported concurrency limit %s', (limit) => {
    expect(new AuthAdmission(limit).getStats()).toEqual({
      inFlight: 0,
      maxInFlight: limit,
    });
  });

  it.each([0, -1, 1.5, NaN, Infinity, 129])('rejects unsupported concurrency limit %s', (limit) => {
    expect(() => new AuthAdmission(limit)).toThrow(RangeError);
  });
});
