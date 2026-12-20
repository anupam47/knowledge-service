import { AppError } from '../../../shared/errors/app-error.js';

export const MAX_SEARCHABLE_DOCUMENT_BYTES = 1024 * 1024;

function invalidText(): AppError {
  return new AppError('SEARCHABLE_TEXT_INVALID', 422, 'Document contains invalid searchable text');
}

function textTooLarge(): AppError {
  return new AppError(
    'SEARCHABLE_TEXT_TOO_LARGE',
    422,
    'Searchable document exceeds the supported size',
  );
}

export function normalizeSearchableText(value: string): string {
  if (Buffer.byteLength(value, 'utf8') > MAX_SEARCHABLE_DOCUMENT_BYTES) {
    throw textTooLarge();
  }

  // Preserve permitted whitespace but reject
  // unsupported control characters.
  const charactersToValidate = value.replace(/[\r\n\t]/gu, '');

  if (/\p{Cc}/u.test(charactersToValidate) || /\p{Cs}/u.test(value)) {
    throw invalidText();
  }

  const normalized = value
    .normalize('NFC')
    .replace(/\r\n?|\u2028|\u2029/gu, '\n')
    .split('\n')
    .map((line) => line.replace(/\s+/gu, ' ').trim())
    .join('\n')
    .replace(/\n{3,}/gu, '\n\n')
    .trim();

  if (normalized.length === 0) {
    throw invalidText();
  }

  if (Buffer.byteLength(normalized, 'utf8') > MAX_SEARCHABLE_DOCUMENT_BYTES) {
    throw textTooLarge();
  }

  return normalized;
}
