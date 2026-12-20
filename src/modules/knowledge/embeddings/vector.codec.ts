import { AppError } from '../../../shared/errors/app-error.js';

const MAX_EMBEDDING_DIMENSIONS = 2000;

// Conservative magnitude bounds for numerically stable cosine calculations.
const MIN_SQUARED_NORM = 1e-30;
const MAX_SQUARED_NORM = 1e30;

function invalidVector(message: string): AppError {
  return new AppError('INVALID_EMBEDDING_VECTOR', 400, message);
}

export function serializeVector(vector: readonly number[], dimensions: number): string {
  if (!Number.isInteger(dimensions) || dimensions < 1 || dimensions > MAX_EMBEDDING_DIMENSIONS) {
    throw invalidVector('Invalid embedding dimensions');
  }

  if (vector.length !== dimensions) {
    throw invalidVector('Embedding vector dimensions do not match');
  }

  let squaredNorm = 0;

  const values = Array.from(vector, (value) => {
    if (!Number.isFinite(value)) {
      throw invalidVector('Embedding contains a non-finite value');
    }

    const rounded = Math.fround(value);

    if (!Number.isFinite(rounded)) {
      throw invalidVector('Embedding value exceeds Float32 range');
    }

    squaredNorm += rounded * rounded;

    return rounded;
  });

  if (squaredNorm < MIN_SQUARED_NORM || squaredNorm > MAX_SQUARED_NORM) {
    throw invalidVector('Embedding vector has an invalid magnitude');
  }

  return JSON.stringify(values);
}
