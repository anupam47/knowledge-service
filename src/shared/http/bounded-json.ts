export type HttpResponseErrorCode =
  'INVALID_CONTENT_TYPE' | 'RESPONSE_TOO_LARGE' | 'MISSING_RESPONSE_BODY' | 'INVALID_JSON';

export class HttpResponseError extends Error {
  constructor(public readonly code: HttpResponseErrorCode) {
    super(code);
    this.name = 'HttpResponseError';
  }
}

const MAX_ALLOWED_RESPONSE_BYTES = 10 * 1024 * 1024;

export function discardResponseBody(response: Response): void {
  const body = response.body;

  if (body && !body.locked) {
    void body.cancel().catch(() => undefined);
  }
}

export async function readBoundedJson(response: Response, maxBytes: number): Promise<unknown> {
  if (!Number.isSafeInteger(maxBytes) || maxBytes <= 0 || maxBytes > MAX_ALLOWED_RESPONSE_BYTES) {
    throw new RangeError('Invalid response size limit');
  }

  const contentType = response.headers.get('content-type')?.split(';')[0]?.trim().toLowerCase();

  if (contentType !== 'application/json') {
    discardResponseBody(response);
    throw new HttpResponseError('INVALID_CONTENT_TYPE');
  }

  const contentLength = response.headers.get('content-length');

  if (contentLength !== null && /^\d+$/u.test(contentLength) && Number(contentLength) > maxBytes) {
    discardResponseBody(response);
    throw new HttpResponseError('RESPONSE_TOO_LARGE');
  }

  if (!response.body) {
    throw new HttpResponseError('MISSING_RESPONSE_BODY');
  }

  const reader = response.body.getReader();
  const buffer = new Uint8Array(maxBytes);

  let receivedBytes = 0;

  try {
    while (true) {
      const result = await reader.read();

      if (result.done) {
        break;
      }

      if (result.value.byteLength > maxBytes - receivedBytes) {
        throw new HttpResponseError('RESPONSE_TOO_LARGE');
      }

      buffer.set(result.value, receivedBytes);
      receivedBytes += result.value.byteLength;
    }
  } catch (error: unknown) {
    void reader.cancel().catch(() => undefined);
    throw error;
  } finally {
    reader.releaseLock();
  }

  try {
    const content = new TextDecoder('utf-8', {
      fatal: true,
    }).decode(buffer.subarray(0, receivedBytes));

    const parsed: unknown = JSON.parse(content);

    return parsed;
  } catch {
    throw new HttpResponseError('INVALID_JSON');
  }
}
