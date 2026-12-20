import { createHash, randomUUID } from 'node:crypto';

import { constants } from 'node:fs';

import { link, lstat, mkdir, open, rm } from 'node:fs/promises';

import { join, resolve } from 'node:path';

import { AppError } from '../../shared/errors/app-error.js';

import type { SnapshotReference, SnapshotStorage } from './snapshot-storage.types.js';

const DEFAULT_MAX_BYTES = 16 * 1024 * 1024;

const HARD_MAX_BYTES = 64 * 1024 * 1024;

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/u;

const KEY_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.json$/u;

function hasErrorCode(error: unknown, code: string): boolean {
  return error instanceof Error && 'code' in error && error.code === code;
}

function calculateHash(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function invalidReference(): AppError {
  return new AppError('SNAPSHOT_INVALID_REFERENCE', 400, 'Invalid catalogue snapshot reference');
}

function integrityFailure(): AppError {
  return new AppError(
    'SNAPSHOT_INTEGRITY_FAILED',
    500,
    'Catalogue snapshot integrity verification failed',
  );
}

export class LocalSnapshotStorage implements SnapshotStorage {
  private readonly directory: string;

  constructor(
    directory: string,

    private readonly maxBytes = DEFAULT_MAX_BYTES,
  ) {
    if (
      directory.trim().length === 0 ||
      !Number.isSafeInteger(maxBytes) ||
      maxBytes < 1 ||
      maxBytes > HARD_MAX_BYTES
    ) {
      throw new RangeError('Invalid snapshot storage configuration');
    }

    this.directory = resolve(directory);
  }

  private async verifyDirectory(): Promise<void> {
    const directory = await lstat(this.directory);

    if (!directory.isDirectory() || directory.isSymbolicLink()) {
      throw new AppError(
        'SNAPSHOT_STORAGE_INVALID_DIRECTORY',
        500,
        'Invalid catalogue snapshot directory',
      );
    }
  }

  async put(snapshotId: string, content: Uint8Array): Promise<SnapshotReference> {
    if (!UUID_PATTERN.test(snapshotId)) {
      throw invalidReference();
    }

    if (content.byteLength === 0 || content.byteLength > this.maxBytes) {
      throw new AppError('SNAPSHOT_SIZE_INVALID', 400, 'Catalogue snapshot size is not allowed');
    }

    // Copy caller-provided bytes before asynchronous work.
    const bytes = Buffer.from(content);

    const key = `${snapshotId}.json`;

    const reference: SnapshotReference = {
      key,
      sizeBytes: bytes.byteLength,
      sha256: calculateHash(bytes),
    };

    const destination = join(this.directory, key);

    const temporaryPath = join(this.directory, `.${snapshotId}.${randomUUID()}.tmp`);

    let temporaryCreated = false;

    try {
      await mkdir(this.directory, {
        recursive: true,
        mode: 0o700,
      });

      await this.verifyDirectory();

      try {
        // Exclusive creation prevents temporary-file overwrite.
        const file = await open(temporaryPath, 'wx', 0o600);

        temporaryCreated = true;

        try {
          await file.writeFile(bytes);

          await file.sync();
        } finally {
          await file.close();
        }

        // Publish completed content atomically.
        // Hard-link creation fails if the destination exists.
        await link(temporaryPath, destination);

        return reference;
      } finally {
        if (temporaryCreated) {
          await rm(temporaryPath, { force: true });
        }
      }
    } catch (error: unknown) {
      if (error instanceof AppError) {
        throw error;
      }

      if (hasErrorCode(error, 'EEXIST')) {
        throw new AppError('SNAPSHOT_ALREADY_EXISTS', 409, 'Catalogue snapshot already exists');
      }

      throw new AppError(
        'SNAPSHOT_STORAGE_WRITE_FAILED',
        500,
        'Catalogue snapshot could not be stored',
      );
    }
  }

  async get(reference: SnapshotReference): Promise<Uint8Array | null> {
    if (
      !KEY_PATTERN.test(reference.key) ||
      !/^[0-9a-f]{64}$/u.test(reference.sha256) ||
      !Number.isSafeInteger(reference.sizeBytes) ||
      reference.sizeBytes < 1 ||
      reference.sizeBytes > this.maxBytes
    ) {
      throw invalidReference();
    }

    const filePath = join(this.directory, reference.key);

    try {
      await this.verifyDirectory();

      // Do not follow a symbolic link at the snapshot path.
      const file = await open(filePath, constants.O_RDONLY | constants.O_NOFOLLOW);

      try {
        const details = await file.stat();

        if (!details.isFile() || details.size !== reference.sizeBytes) {
          throw integrityFailure();
        }

        // Read at most one byte beyond the expected size.
        // This also detects a file growing during the read.
        const buffer = Buffer.alloc(reference.sizeBytes + 1);

        let offset = 0;

        while (offset < buffer.byteLength) {
          const result = await file.read(buffer, offset, buffer.byteLength - offset, offset);

          if (result.bytesRead === 0) {
            break;
          }

          offset += result.bytesRead;
        }

        if (offset !== reference.sizeBytes) {
          throw integrityFailure();
        }

        const bytes = buffer.subarray(0, offset);

        if (calculateHash(bytes) !== reference.sha256) {
          throw integrityFailure();
        }

        return bytes;
      } finally {
        await file.close();
      }
    } catch (error: unknown) {
      if (error instanceof AppError) {
        throw error;
      }

      if (hasErrorCode(error, 'ENOENT')) {
        return null;
      }

      throw new AppError(
        'SNAPSHOT_STORAGE_READ_FAILED',
        500,
        'Catalogue snapshot could not be read',
      );
    }
  }
}
