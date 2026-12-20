import { AppError } from '../errors/app-error.js';

export function createRequiredNames(names: readonly string[]): ReadonlySet<string> {
  if (
    names.length === 0 ||
    names.some((name) => name.length === 0 || name.length > 128 || name !== name.trim())
  ) {
    throw new Error('Invalid authorization policy');
  }

  return new Set(names);
}

export function accessDenied(): AppError {
  return new AppError('AUTH_FORBIDDEN', 403, 'Access denied');
}
