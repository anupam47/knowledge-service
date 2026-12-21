import assert from 'node:assert/strict';
import request from 'supertest';
import { createHash, randomBytes } from 'node:crypto';

import { createApp } from '../src/app.js';

import { parseEnv } from '../src/config/env.js';

import type { LlmProvider } from '../src/integrations/llm/llm.provider.js';

import { RagService } from '../src/modules/knowledge/rag/rag.service.js';

import { RuntimeState } from '../src/shared/runtime-state.js';
import { parsePostgresEnv } from '../src/config/postgres-env.js';

import type { EmbeddingProvider } from '../src/integrations/embeddings/embedding.provider.js';

import { createPostgresDatabase } from '../src/integrations/postgres/postgres.database.js';

import type { PostgresQueryExecutor } from '../src/integrations/postgres/postgres.transaction.js';

import { EmbeddingRepository } from '../src/modules/knowledge/embeddings/embedding.repository.js';

import { EmbeddingProfileRepository } from '../src/modules/knowledge/embeddings/embedding-profile.repository.js';

import type { EmbeddingProfileReference } from '../src/modules/knowledge/embeddings/chunk-embedding.types.js';

import type { CreateEmbeddingProfileInput } from '../src/modules/knowledge/embeddings/embedding.types.js';

import { CatalogRetriever } from '../src/modules/knowledge/retrieval/catalog-retriever.js';

import { VectorSearchRepository } from '../src/modules/knowledge/retrieval/vector-search.repository.js';

import type { SourceEntityType } from '../src/modules/knowledge/sources/source.types.js';

import { createLogger } from '../src/shared/logger/logger.js';

import { assertCatalogVerificationAccess } from './catalog-verification.config.js';

async function insertFixture(
  transaction: PostgresQueryExecutor,
  profile: EmbeddingProfileReference,
  externalId: string,
  entityType: SourceEntityType,
  accessScope: string | null,
  vector: readonly number[],
): Promise<void> {
  const content = `Temporary retrieval verification ${externalId}`;

  const hash = createHash('sha256').update(content).digest('hex');

  const metadata = accessScope === null ? {} : { accessScope };

  const result = await transaction.query<{ id: string }>(
    `
      WITH inserted_source AS (
        INSERT INTO knowledge.sources (
          source_system,
          entity_type,
          external_id
        )
        VALUES ('taans', $1, $2)
        RETURNING id
      ),

      inserted_document AS (
        INSERT INTO knowledge.documents (
          source_id,
          revision,
          title,
          content,
          content_hash,
          is_current
        )
        SELECT id, 1, $3, $3, $4, TRUE
        FROM inserted_source
        RETURNING id
      )

      INSERT INTO knowledge.document_chunks (
        document_id,
        chunk_index,
        content,
        content_hash,
        metadata
      )
      SELECT id, 0, $3, $4, $5::jsonb
      FROM inserted_document
      RETURNING id
    `,
    [entityType, externalId, content, hash, JSON.stringify(metadata)],
  );

  const chunk = result.rows[0];

  assert.ok(chunk);

  await new EmbeddingRepository(transaction).insertMany(profile, [{ chunkId: chunk.id, vector }]);
}

async function main(): Promise<void> {
  const env = parseEnv(process.env);

  const postgres = parsePostgresEnv(process.env, env.NODE_ENV);

  const expectedDatabase = assertCatalogVerificationAccess(env, postgres);

  const database = createPostgresDatabase(postgres, createLogger(env));

  const ids = {
    product: randomBytes(12).toString('hex'),
    category: randomBytes(12).toString('hex'),
    unauthorized: randomBytes(12).toString('hex'),
    missingScope: randomBytes(12).toString('hex'),
  };

  const profileInput: CreateEmbeddingProfileInput = {
    provider: 'verification',
    model: `catalog-retrieval-${ids.product}`,
    dimensions: 3,
    configurationVersion: 1,
    configuration: {
      similarityMetric: 'cosine',
    },
  };

  const rollback = new Error('Verification completed');

  try {
    const identity = await database.query<{
      database_name: string;
      role_name: string;
    }>(`
      SELECT
        current_database() AS database_name,
        current_user AS role_name
    `);

    assert.equal(identity.rows[0]?.database_name, expectedDatabase);

    assert.equal(identity.rows[0]?.role_name, 'knowledge_app');

    console.log('PASS: Approved database and application role verified');

    await assert.rejects(
      database.withTransaction(async (transaction) => {
        const profiles = new EmbeddingProfileRepository(transaction);

        const profile = await profiles.getOrCreate(profileInput);

        await insertFixture(
          transaction,
          profile,
          ids.product,
          'product',
          'authenticated_catalog',
          [0.8, 0.6, 0],
        );

        await insertFixture(
          transaction,
          profile,
          ids.category,
          'category',
          'authenticated_catalog',
          [0, 1, 0],
        );

        await insertFixture(
          transaction,
          profile,
          ids.unauthorized,
          'product',
          'private',
          [1, 0, 0],
        );

        await insertFixture(transaction, profile, ids.missingScope, 'product', null, [1, 0, 0]);

        const provider: EmbeddingProvider = {
          profile: profileInput,

          embedBatch: (inputs) =>
            Promise.resolve(
              inputs.map(() => ({
                vector: [1, 0, 0],
                inputTokenCount: 1,
              })),
            ),
        };

        const retriever = new CatalogRetriever(
          provider,
          profiles,
          new VectorSearchRepository(transaction),
        );

        const authorization = {
          authContext: {
            userId: randomBytes(12).toString('hex'),
            sessionId: '50000000-0000-4000-8000-000000000001',
            role: 'customer',
            permissions: [],
            expiresAt: new Date(Date.now() + 60_000).toISOString(),
          },
        };

        const query = 'cotton clothing';

        const top = await retriever.retrieve(authorization, { query, limit: 1 });

        assert.equal(top.chunks.length, 1);

        assert.equal(top.chunks[0]?.externalId, ids.product);

        console.log('PASS: Access scope applied before Top-K');

        const all = await retriever.retrieve(authorization, { query, limit: 10 });

        assert.deepEqual(
          all.chunks.map((chunk) => chunk.externalId),
          [ids.product, ids.category],
        );

        console.log('PASS: Unauthorized chunks excluded');
        console.log('PASS: Chunks without access scope excluded');

        for (const entityType of ['product', 'category'] as const) {
          const result = await retriever.retrieve(authorization, {
            query,
            filters: { entityType },
          });

          assert.deepEqual(
            result.chunks.map((chunk) => chunk.externalId),
            [ids[entityType]],
          );
        }

        console.log('PASS: Product and category filters verified');

        const exact = await retriever.retrieve(authorization, {
          query,
          filters: {
            externalId: ids.product,
          },
        });

        assert.deepEqual(
          exact.chunks.map((chunk) => chunk.externalId),
          [ids.product],
        );

        console.log('PASS: External identity filter verified');

        const incompatible = await retriever.retrieve(authorization, {
          query,
          filters: {
            entityType: 'category',
            externalId: ids.product,
          },
        });

        assert.deepEqual(incompatible.chunks, []);

        console.log('PASS: Combined filters verified');

        for (const externalId of [ids.unauthorized, ids.missingScope]) {
          const denied = await retriever.retrieve(authorization, {
            query,
            filters: { externalId },
          });

          assert.deepEqual(denied.chunks, []);
        }

        console.log('PASS: Explicit filters cannot bypass access scope');

        let generationCalls = 0;

        const llm: LlmProvider = {
          generate(input) {
            generationCalls += 1;

            const payload: unknown = JSON.parse(input.userContent);

            const expectedContent = `Temporary retrieval verification ${ids.product}`;

            assert.deepEqual(payload, {
              question: query,
              evidence: [
                {
                  citationId: 'E1',
                  title: expectedContent,
                  content: expectedContent,
                },
              ],
            });

            return Promise.resolve(
              JSON.stringify({
                status: 'answered',
                answer: 'This is a temporary catalogue verification source.',
                citationIds: ['E1'],
              }),
            );
          },
        };

        const ragService = new RagService(retriever, llm, {
          getProductsPage: () => Promise.reject(new Error('Unexpected live commerce request')),
        });

        const app = createApp(
          env,
          new RuntimeState(),
          '1.0.0',
          createLogger(env),
          {
            check: () => Promise.resolve(true),
          },
          {
            validateAccessToken(accessToken) {
              assert.equal(accessToken, 'test.valid.token');

              return Promise.resolve(authorization.authContext);
            },
          },
          ragService,
        );

        const searchPath = '/api/v1/knowledge/search';

        const successful = await request(app)
          .post(searchPath)
          .set('Authorization', 'Bearer test.valid.token')
          .send({
            query,
            filters: {
              externalId: ids.product,
            },
          });

        assert.equal(successful.status, 200);

        const topChunk = top.chunks[0];

        assert.ok(topChunk);

        assert.deepEqual(successful.body, {
          success: true,
          data: {
            status: 'answered',
            answer: 'This is a temporary catalogue verification source.',
            citations: [
              {
                citationId: 'E1',
                sourceRef: `taans:product:${ids.product}`,
                sourceSystem: 'taans',
                entityType: 'product',
                externalId: ids.product,
                title: topChunk.title,
                documentId: topChunk.documentId,
                chunkId: topChunk.chunkId,
                chunkIndex: topChunk.chunkIndex,
              },
            ],
            commerce: null,
          },
        });

        assert.equal(successful.headers['cache-control'], 'no-store');

        assert.equal(generationCalls, 1);

        console.log('PASS: Authenticated end-to-end RAG response verified');
        console.log('PASS: Actual PostgreSQL citation provenance verified');

        const insufficient = await request(app)
          .post(searchPath)
          .set('Authorization', 'Bearer test.valid.token')
          .send({
            query,
            filters: {
              externalId: ids.unauthorized,
            },
          });

        assert.equal(insufficient.status, 200);

        assert.deepEqual(insufficient.body, {
          success: true,
          data: {
            status: 'insufficient_evidence',
            answer: 'There is not enough catalogue evidence to answer this question.',
            citations: [],
            commerce: null,
          },
        });

        assert.equal(generationCalls, 1);

        console.log('PASS: Insufficient evidence skipped generation');

        const unauthenticated = await request(app).post(searchPath).send({ query });

        assert.equal(unauthenticated.status, 401);
        assert.equal(generationCalls, 1);

        console.log('PASS: Unauthenticated request rejected before generation');

        throw rollback;
      }),

      (error) => error === rollback,
    );

    const remaining = await database.query<{ count: number }>(
      `
        SELECT COUNT(*)::integer AS count
        FROM knowledge.sources
        WHERE external_id = ANY($1::text[])
      `,
      [Object.values(ids)],
    );

    assert.equal(remaining.rows[0]?.count, 0);

    assert.equal(await new EmbeddingProfileRepository(database).findByIdentity(profileInput), null);

    console.log('PASS: Temporary fixtures rolled back');
    console.log('All PostgreSQL catalogue retrieval checks passed');
  } finally {
    await database.close();

    console.log('PASS: PostgreSQL pool closed');
  }
}

await main();
