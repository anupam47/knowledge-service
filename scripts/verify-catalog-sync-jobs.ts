import assert from 'node:assert/strict';

import { parseEnv } from '../src/config/env.js';

import { parsePostgresEnv } from '../src/config/postgres-env.js';

import { createPostgresDatabase } from '../src/integrations/postgres/postgres.database.js';

import { assertCatalogVerificationAccess } from './catalog-verification.config.js';

import { CatalogSyncJobRepository } from '../src/modules/knowledge/jobs/catalog-sync-job.repository.js';

import type { CatalogSyncJobInput } from '../src/modules/knowledge/jobs/catalog-sync-job.types.js';

import { AppError } from '../src/shared/errors/app-error.js';

import { createLogger } from '../src/shared/logger/logger.js';

async function main(): Promise<void> {
  const environment = parseEnv(process.env);

  const postgres = parsePostgresEnv(process.env, environment.NODE_ENV);

  const expectedDatabase = assertCatalogVerificationAccess(environment, postgres);

  const database = createPostgresDatabase(postgres, createLogger(environment));

  const repository = new CatalogSyncJobRepository(database);

  const jobIds: string[] = [];

  async function createJob(input: CatalogSyncJobInput) {
    const job = await repository.create(input);

    jobIds.push(job.id);

    return job;
  }

  try {
    const connection = await database.query<{
      database_name: string;
      database_user: string;
    }>(`
      SELECT
        current_database() AS database_name,
        current_user AS database_user
    `);

    assert.equal(connection.rows[0]?.database_name, expectedDatabase);

    assert.equal(connection.rows[0]?.database_user, 'knowledge_app');

    console.log('PASS: Local database and application role verified');

    // Scenario 1:
    // Initial job creation and selection guards.

    const first = await createJob({
      productLimit: 2,
      categoryLimit: 1,
    });

    assert.equal(first.status, 'running');
    assert.equal(first.selectionReady, false);
    assert.equal(first.processedCount, 0);
    assert.equal(first.finishedAt, null);

    assert.equal(await repository.recordOutcome(first.id, 'created'), null);

    console.log('PASS: Initial job state verified');
    console.log('PASS: Progress before selection rejected');

    const selection = await repository.setSelection(first.id, {
      productCount: 2,
      categoryCount: 1,
    });

    assert.ok(selection);
    assert.equal(selection.selectionReady, true);
    assert.equal(selection.selectedCount, 3);

    assert.equal(
      await repository.setSelection(first.id, {
        productCount: 1,
        categoryCount: 1,
      }),
      null,
    );

    console.log('PASS: Selection persisted');
    console.log('PASS: Duplicate selection rejected');

    // Scenario 2:
    // Successful completion with durable counters.

    assert.ok(await repository.recordOutcome(first.id, 'created'));

    assert.ok(await repository.recordOutcome(first.id, 'unchanged'));

    assert.ok(await repository.recordOutcome(first.id, 'created'));

    const completed = await repository.finish(first.id, null);

    assert.ok(completed);

    assert.equal(completed.status, 'completed');
    assert.equal(completed.createdCount, 2);
    assert.equal(completed.unchangedCount, 1);
    assert.equal(completed.processedCount, 3);
    assert.equal(completed.failedCount, 0);
    assert.equal(completed.failureCode, null);
    assert.ok(completed.finishedAt);

    console.log('PASS: Completed job counters verified');

    assert.equal(await repository.recordOutcome(first.id, 'created'), null);

    assert.equal(await repository.finish(first.id, null), null);

    console.log('PASS: Terminal job cannot be modified');

    // Scenario 3:
    // Partial completion.

    const partial = await createJob({
      productLimit: 2,
      categoryLimit: 0,
    });

    assert.ok(
      await repository.setSelection(partial.id, {
        productCount: 2,
        categoryCount: 0,
      }),
    );

    assert.ok(await repository.recordOutcome(partial.id, 'created'));

    assert.ok(await repository.recordOutcome(partial.id, 'failed'));

    const partialResult = await repository.finish(partial.id, null);

    assert.ok(partialResult);
    assert.equal(partialResult.status, 'partial');
    assert.equal(partialResult.processedCount, 2);
    assert.equal(partialResult.createdCount, 1);
    assert.equal(partialResult.failedCount, 1);

    console.log('PASS: Partial completion verified');

    // Scenario 4:
    // Discovery failure before selection.

    const failed = await createJob({
      productLimit: 1,
      categoryLimit: 1,
    });

    const failedResult = await repository.finish(failed.id, 'CATALOG_SCAN_INCONSISTENT');

    assert.ok(failedResult);
    assert.equal(failedResult.status, 'failed');
    assert.equal(failedResult.selectionReady, false);
    assert.equal(failedResult.processedCount, 0);

    assert.equal(failedResult.failureCode, 'CATALOG_SCAN_INCONSISTENT');

    console.log('PASS: Discovery failure persisted');

    // Scenario 5:
    // Verified empty catalogue selection.

    const empty = await createJob({
      productLimit: 1,
      categoryLimit: 1,
    });

    assert.ok(
      await repository.setSelection(empty.id, {
        productCount: 0,
        categoryCount: 0,
      }),
    );

    const emptyResult = await repository.finish(empty.id, null);

    assert.ok(emptyResult);
    assert.equal(emptyResult.status, 'completed');
    assert.equal(emptyResult.selectionReady, true);
    assert.equal(emptyResult.selectedCount, 0);
    assert.equal(emptyResult.processedCount, 0);

    console.log('PASS: Empty catalogue job completed');

    // Scenario 6:
    // Concurrent progress cannot exceed selection.

    const concurrent = await createJob({
      productLimit: 1,
      categoryLimit: 0,
    });

    assert.ok(
      await repository.setSelection(concurrent.id, {
        productCount: 1,
        categoryCount: 0,
      }),
    );

    const simultaneous = await Promise.all([
      repository.recordOutcome(concurrent.id, 'created'),

      repository.recordOutcome(concurrent.id, 'created'),
    ]);

    assert.equal(simultaneous.filter((job) => job !== null).length, 1);

    const concurrentResult = await repository.finish(concurrent.id, null);

    assert.ok(concurrentResult);

    assert.equal(concurrentResult.status, 'completed');

    assert.equal(concurrentResult.processedCount, 1);

    assert.equal(concurrentResult.createdCount, 1);

    console.log('PASS: Concurrent progress serialized');

    console.log('PASS: Selected record count cannot be exceeded');

    // Scenario 7:
    // Job progress rolls back with its transaction.

    const rollbackJob = await createJob({
      productLimit: 1,
      categoryLimit: 0,
    });

    assert.ok(
      await repository.setSelection(rollbackJob.id, {
        productCount: 1,
        categoryCount: 0,
      }),
    );

    const expectedError = new Error('Intentional transaction rollback');

    await assert.rejects(
      database.withTransaction(async (transaction) => {
        const transactionalRepository = new CatalogSyncJobRepository(transaction);

        const progress = await transactionalRepository.recordOutcome(rollbackJob.id, 'created');

        assert.ok(progress);
        assert.equal(progress.processedCount, 1);

        throw expectedError;
      }),
      (error: unknown) => error === expectedError,
    );

    const persisted = await database.query<{
      processed_count: number;
      created_count: number;
    }>(
      `
        SELECT
          processed_count,
          created_count
        FROM knowledge.catalog_sync_jobs
        WHERE id = $1
      `,
      [rollbackJob.id],
    );

    assert.equal(persisted.rows[0]?.processed_count, 0);

    assert.equal(persisted.rows[0]?.created_count, 0);

    console.log('PASS: Transaction rollback removed job progress');

    const rollbackResult = await repository.finish(
      rollbackJob.id,
      'CATALOG_SYNC_PROCESSING_FAILED',
    );

    assert.ok(rollbackResult);
    assert.equal(rollbackResult.status, 'failed');
    assert.equal(rollbackResult.processedCount, 0);

    console.log('PASS: Rolled-back job finalized safely');

    console.log('All 7 PostgreSQL catalogue job scenarios passed');
  } finally {
    try {
      if (jobIds.length > 0) {
        const cleanup = await database.query(
          `
            DELETE FROM knowledge.catalog_sync_jobs
            WHERE id = ANY($1::uuid[])
          `,
          [jobIds],
        );

        assert.equal(cleanup.rowCount, jobIds.length);

        console.log('PASS: Temporary verification jobs removed');
      }
    } finally {
      await database.close();

      console.log('PASS: PostgreSQL pool closed');
    }
  }
}

main().catch((error: unknown) => {
  if (error instanceof AppError) {
    console.error('Catalogue job verification failed', { code: error.code });
  } else if (error instanceof assert.AssertionError) {
    console.error(error.message);
  } else {
    console.error('Unexpected catalogue job verification failure');
  }

  process.exitCode = 1;
});
