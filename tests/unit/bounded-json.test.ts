import { describe, expect, it, vi } from 'vitest';

import { discardResponseBody, readBoundedJson } from '../../src/shared/http/bounded-json.js';

function jsonResponse(content: string, headers: Record<string, string> = {}): Response {
  return new Response(content, {
    headers: {
      'content-type': 'application/json',
      ...headers,
    },
  });
}

describe('Bounded HTTP JSON response reader', () => {
  it('reads a valid JSON response', async () => {
    await expect(readBoundedJson(jsonResponse('{"success":true}'), 1024)).resolves.toEqual({
      success: true,
    });
  });

  it('accepts JSON with a charset parameter', async () => {
    const response = jsonResponse('{"success":true}', {
      'content-type': 'application/json; charset=utf-8',
    });

    await expect(readBoundedJson(response, 1024)).resolves.toEqual({
      success: true,
    });
  });

  it('accepts a response exactly at the byte limit', async () => {
    const content = '{"value":123}';
    const size = Buffer.byteLength(content);

    await expect(readBoundedJson(jsonResponse(content), size)).resolves.toEqual({ value: 123 });
  });

  it('counts UTF-8 bytes rather than string characters', async () => {
    const content = '{"name":"नमस्ते"}';
    const size = Buffer.byteLength(content);

    await expect(readBoundedJson(jsonResponse(content), size)).resolves.toEqual({ name: 'नमस्ते' });

    await expect(readBoundedJson(jsonResponse(content), size - 1)).rejects.toMatchObject({
      code: 'RESPONSE_TOO_LARGE',
    });
  });

  it('rejects a declared content length exceeding the limit', async () => {
    const response = jsonResponse('{}', {
      'content-length': '5000',
    });

    await expect(readBoundedJson(response, 1024)).rejects.toMatchObject({
      code: 'RESPONSE_TOO_LARGE',
    });
  });

  it('rejects an oversized body without content length', async () => {
    await expect(
      readBoundedJson(jsonResponse(JSON.stringify('x'.repeat(200))), 100),
    ).rejects.toMatchObject({
      code: 'RESPONSE_TOO_LARGE',
    });
  });

  it('does not trust an understated content length', async () => {
    const response = jsonResponse(JSON.stringify('x'.repeat(200)), {
      'content-length': '2',
    });

    await expect(readBoundedJson(response, 100)).rejects.toMatchObject({
      code: 'RESPONSE_TOO_LARGE',
    });
  });

  it('reads JSON arriving in multiple chunks', async () => {
    const encoder = new TextEncoder();

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('{"success":'));
        controller.enqueue(encoder.encode('true}'));
        controller.close();
      },
    });

    const response = new Response(stream, {
      headers: {
        'content-type': 'application/json',
      },
    });

    await expect(readBoundedJson(response, 1024)).resolves.toEqual({
      success: true,
    });
  });

  it('rejects accumulated chunks exceeding the total limit', async () => {
    const encoder = new TextEncoder();

    const stream = new ReadableStream<Uint8Array>({
      start(controller) {
        controller.enqueue(encoder.encode('{"value":"'));
        controller.enqueue(encoder.encode('abcdefghijk'));
        controller.enqueue(encoder.encode('"}'));
        controller.close();
      },
    });

    const response = new Response(stream, {
      headers: {
        'content-type': 'application/json',
      },
    });

    await expect(readBoundedJson(response, 15)).rejects.toMatchObject({
      code: 'RESPONSE_TOO_LARGE',
    });
  });

  it('rejects HTML responses', async () => {
    const response = new Response('<html>Error</html>', {
      headers: {
        'content-type': 'text/html',
      },
    });

    await expect(readBoundedJson(response, 1024)).rejects.toMatchObject({
      code: 'INVALID_CONTENT_TYPE',
    });
  });

  it('rejects missing content type', async () => {
    const response = new Response(new Uint8Array([123, 125]));

    await expect(readBoundedJson(response, 1024)).rejects.toMatchObject({
      code: 'INVALID_CONTENT_TYPE',
    });
  });

  it('rejects missing response body', async () => {
    const response = new Response(null, {
      headers: {
        'content-type': 'application/json',
      },
    });

    await expect(readBoundedJson(response, 1024)).rejects.toMatchObject({
      code: 'MISSING_RESPONSE_BODY',
    });
  });

  it('rejects malformed JSON without exposing its content', async () => {
    await expect(
      readBoundedJson(jsonResponse('private-invalid-content'), 1024),
    ).rejects.toMatchObject({
      code: 'INVALID_JSON',
      message: 'INVALID_JSON',
    });
  });

  it('rejects invalid UTF-8', async () => {
    const response = new Response(new Uint8Array([0xff, 0xfe]), {
      headers: {
        'content-type': 'application/json',
      },
    });

    await expect(readBoundedJson(response, 1024)).rejects.toMatchObject({
      code: 'INVALID_JSON',
    });
  });

  it.each([0, -1, 1.5, NaN, Infinity, 10 * 1024 * 1024 + 1])(
    'rejects an invalid byte limit: %s',
    async (limit) => {
      await expect(readBoundedJson(jsonResponse('{}'), limit)).rejects.toBeInstanceOf(RangeError);
    },
  );

  it('preserves underlying stream errors', async () => {
    const expected = new Error('Stream failed');

    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        controller.error(expected);
      },
    });

    const response = new Response(stream, {
      headers: {
        'content-type': 'application/json',
      },
    });

    await expect(readBoundedJson(response, 1024)).rejects.toBe(expected);

    expect(response.body?.locked).toBe(false);
  });

  it('cancels an unused response body', () => {
    const cancel = vi.fn();

    const response = new Response(new ReadableStream<Uint8Array>({ cancel }));

    discardResponseBody(response);

    expect(cancel).toHaveBeenCalledOnce();
  });

  it('does not cancel a locked response body', () => {
    const cancel = vi.fn();

    const response = new Response(new ReadableStream<Uint8Array>({ cancel }));

    const reader = response.body?.getReader();

    try {
      discardResponseBody(response);
      expect(cancel).not.toHaveBeenCalled();
    } finally {
      reader?.releaseLock();
    }
  });

  it('handles a response without a body', () => {
    expect(() => {
      discardResponseBody(new Response(null));
    }).not.toThrow();
  });
});
