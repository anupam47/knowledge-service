import { describe, expect, it } from 'vitest';

import { parseRetryAfterMs } from '../../src/shared/http/retry-after.js';

describe('HTTP Retry-After parser', () => {
  it.each([
    { value: '0', expected: 0 },
    { value: '1', expected: 1000 },
    { value: '30', expected: 30_000 },
    { value: ' 60 ', expected: 60_000 },
  ])('converts $value seconds to milliseconds', ({ value, expected }) => {
    expect(parseRetryAfterMs(value)).toBe(expected);
  });

  it('accepts a future HTTP date', () => {
    const now = Date.parse('2030-01-01T00:00:00.000Z');

    const header = new Date(now + 10_000).toUTCString();

    expect(parseRetryAfterMs(header, now)).toBe(10_000);
  });

  it('returns zero for a past HTTP date', () => {
    const now = Date.parse('2030-01-01T00:00:00.000Z');

    const header = new Date(now - 10_000).toUTCString();

    expect(parseRetryAfterMs(header, now)).toBe(0);
  });

  it.each([null, '', '-1', '1.5', 'Infinity', 'invalid', '9007199254740991', '2030-01-01'])(
    'rejects an invalid Retry-After value: %s',
    (value) => {
      expect(parseRetryAfterMs(value)).toBeNull();
    },
  );
});
