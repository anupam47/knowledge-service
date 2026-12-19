// Never log arbitrary messages, stacks or provider error payloads. They can
// contain user input, connection strings, tokens or another service's response.
const allowedNames = new Set([
  'Error',
  'TypeError',
  'RangeError',
  'SyntaxError',
  'ReferenceError',
  'AggregateError',
  'AbortError',
  'TimeoutError',
]);

const allowedSystemCodes = new Set([
  'EADDRINUSE',
  'EACCES',
  'ECONNREFUSED',
  'ECONNRESET',
  'ETIMEDOUT',
  'ENOTFOUND',
  'EAI_AGAIN',
  'EPIPE',
  'ERR_HTTP_HEADERS_SENT',
  'ERR_SERVER_NOT_RUNNING',
]);

interface SafeErrorDetails {
  name: string;
  code?: string;
}

export function safeErrorDetails(error: unknown): SafeErrorDetails {
  if (!(error instanceof Error)) {
    return { name: 'UnknownError' };
  }

  const details: SafeErrorDetails = {
    name: allowedNames.has(error.name) ? error.name : 'Error',
  };

  if ('code' in error && typeof error.code === 'string' && allowedSystemCodes.has(error.code)) {
    details.code = error.code;
  }

  return details;
}
