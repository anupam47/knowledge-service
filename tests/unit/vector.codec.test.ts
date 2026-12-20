import { describe, expect, it } from 'vitest';

import { serializeVector } from '../../src/modules/knowledge/embeddings/vector.codec.js';

describe('Vector codec', () => {
  it('serializes values using Float32 precision', () => {
    const vector = [0.1, -0.2, 0.3];

    expect(serializeVector(vector, 3)).toBe(JSON.stringify(vector.map(Math.fround)));
  });

  it('rejects a vector with mismatched dimensions', () => {
    expect(() => serializeVector([1, 0], 3)).toThrow('Embedding vector dimensions do not match');
  });

  it.each([0, 2001, 1.5, Number.NaN])('rejects invalid expected dimensions: %s', (dimensions) => {
    expect(() => serializeVector([1], dimensions)).toThrow('Invalid embedding dimensions');
  });

  it.each([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])(
    'rejects a non-finite vector value: %s',
    (value) => {
      expect(() => serializeVector([value, 1], 2)).toThrow('Embedding contains a non-finite value');
    },
  );

  it('rejects Float32 overflow', () => {
    expect(() => serializeVector([Number.MAX_VALUE], 1)).toThrow(
      'Embedding value exceeds Float32 range',
    );
  });

  it('rejects a zero vector', () => {
    expect(() => serializeVector([0, 0, 0], 3)).toThrow(
      'Embedding vector has an invalid magnitude',
    );
  });

  it.each([1e-20, 1e20])('rejects an unsafe vector magnitude: %s', (value) => {
    expect(() => serializeVector([value], 1)).toThrow('Embedding vector has an invalid magnitude');
  });
});
