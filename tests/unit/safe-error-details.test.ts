import { describe, expect, it } from 'vitest';
import { safeErrorDetails } from '../../src/shared/logger/safe-error-details.js';

describe('safe error diagnostics', () => {
  it('retains an allowlisted system error code and name', () => {
    const error = Object.assign(new TypeError('private request content'), {
      code: 'ECONNRESET',
    });

    expect(safeErrorDetails(error)).toEqual({
      name: 'TypeError',
      code: 'ECONNRESET',
    });
  });

  it('does not retain arbitrary names or codes', () => {
    const error = Object.assign(new Error('private content'), {
      name: 'unauthorized private value',
      code: 'private code',
    });

    expect(safeErrorDetails(error)).toEqual({ name: 'Error' });
  });

  it('omits messages and stacks containing secrets', () => {
    const details = safeErrorDetails(new Error('apiKey=private-secret'));

    expect(details).toEqual({ name: 'Error' });
    expect(JSON.stringify(details)).not.toContain('private-secret');
  });

  it('handles non-Error inputs without serializing them', () => {
    expect(safeErrorDetails({ password: 'hidden' })).toEqual({
      name: 'UnknownError',
    });
    expect(safeErrorDetails(null)).toEqual({ name: 'UnknownError' });
  });
});
