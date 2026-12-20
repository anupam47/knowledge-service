import { describe, expect, it, vi } from 'vitest';

import type { PostgresDatabase } from '../../src/integrations/postgres/postgres.database.js';

import type { PostgresQueryExecutor } from '../../src/integrations/postgres/postgres.transaction.js';

import type { CatalogCategoryDto } from '../../src/integrations/taans/catalog.types.js';

import { SourceRepository } from '../../src/modules/knowledge/sources/source.repository.js';

import type { KnowledgeSource } from '../../src/modules/knowledge/sources/source.types.js';

import { DocumentRepository } from '../../src/modules/knowledge/documents/document.repository.js';

import type { KnowledgeDocument } from '../../src/modules/knowledge/documents/document.types.js';

import { CatalogIngestionService } from '../../src/modules/knowledge/ingestion/catalog-ingestion.service.js';

import { normalizeCatalogDocument } from '../../src/modules/knowledge/ingestion/catalog-document.normalizer.js';

const SOURCE_ID = '11111111-1111-4111-8111-111111111111';

const DOCUMENT_ID = '22222222-2222-4222-8222-222222222222';

const EXTERNAL_ID = 'aaaaaaaaaaaaaaaaaaaaaaaa';

const FIRST_TIMESTAMP = '2026-01-01T10:00:00.000Z';

const SECOND_TIMESTAMP = '2026-01-02T10:00:00.000Z';

const THIRD_TIMESTAMP = '2026-01-03T10:00:00.000Z';

function createEntity(
  sourceUpdatedAt = FIRST_TIMESTAMP,
  description = 'Comfortable clothing',
): CatalogCategoryDto {
  return {
    sourceSystem: 'taans',
    entityType: 'category',
    externalId: EXTERNAL_ID,
    status: 'active',
    sourceUpdatedAt,

    knowledge: {
      name: 'Clothing',
      slug: 'clothing',
      description,
      parentCategories: [],
      level: 0,
    },
  };
}

function createSource(sourceUpdatedAt = FIRST_TIMESTAMP): KnowledgeSource {
  const timestamp = new Date(sourceUpdatedAt);

  return {
    id: SOURCE_ID,
    sourceSystem: 'taans',
    entityType: 'category',
    externalId: EXTERNAL_ID,
    status: 'active',
    sourceUpdatedAt: timestamp,
    lastSyncedAt: timestamp,
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

function createDocument(entity = createEntity(), revision = 1): KnowledgeDocument {
  const normalized = normalizeCatalogDocument(entity);

  return {
    id: DOCUMENT_ID,
    sourceId: SOURCE_ID,
    revision,
    title: normalized.title,
    content: normalized.content,
    contentHash: normalized.contentHash,
    metadata: normalized.metadata,
    sourceUpdatedAt: normalized.source.sourceUpdatedAt,

    isCurrent: false,

    createdAt: new Date(FIRST_TIMESTAMP),
    updatedAt: new Date(FIRST_TIMESTAMP),
  };
}

function createFixture(source = createSource()) {
  const transaction: PostgresQueryExecutor = {
    query: () => Promise.reject(new Error('Unexpected database query')),
  };

  const database: Pick<PostgresDatabase, 'withTransaction'> = {
    withTransaction: (work) => work(transaction),
  };

  const lock = vi.spyOn(SourceRepository.prototype, 'lockForIngestion').mockResolvedValue(source);

  const upsert = vi.spyOn(SourceRepository.prototype, 'upsert').mockImplementation((input) =>
    Promise.resolve({
      ...source,
      ...input,
    }),
  );

  const findLatest = vi
    .spyOn(DocumentRepository.prototype, 'findLatestBySourceId')
    .mockResolvedValue(null);

  const insertDraft = vi
    .spyOn(DocumentRepository.prototype, 'insertDraft')
    .mockImplementation((input) =>
      Promise.resolve({
        ...input,
        id: DOCUMENT_ID,
        isCurrent: false,
        createdAt: new Date(FIRST_TIMESTAMP),
        updatedAt: new Date(FIRST_TIMESTAMP),
      }),
    );

  const deactivateCurrent = vi
    .spyOn(DocumentRepository.prototype, 'deactivateCurrent')
    .mockResolvedValue(0);

  const activateRevision = vi
    .spyOn(DocumentRepository.prototype, 'activateRevision')
    .mockResolvedValue(null);

  return {
    service: new CatalogIngestionService(database),
    lock,
    upsert,
    findLatest,
    insertDraft,
    deactivateCurrent,
    activateRevision,
  };
}

describe('Catalogue ingestion service', () => {
  it('creates the first document draft', async () => {
    const fixture = createFixture();

    const entity = createEntity();

    const normalized = normalizeCatalogDocument(entity);

    const result = await fixture.service.ingest(entity);

    expect(result).toEqual({
      outcome: 'created',
      sourceId: SOURCE_ID,
      documentId: DOCUMENT_ID,
      revision: 1,
    });

    expect(fixture.lock).toHaveBeenCalledWith(normalized.source);

    expect(fixture.insertDraft).toHaveBeenCalledWith({
      sourceId: SOURCE_ID,
      revision: 1,
      title: normalized.title,
      content: normalized.content,
      contentHash: normalized.contentHash,
      sourceUpdatedAt: normalized.source.sourceUpdatedAt,
      metadata: normalized.metadata,
    });
  });

  it('does not activate a newly ingested document', async () => {
    const fixture = createFixture();

    await fixture.service.ingest(createEntity());

    expect(fixture.activateRevision).not.toHaveBeenCalled();

    expect(fixture.deactivateCurrent).not.toHaveBeenCalled();
  });

  it('reuses the latest draft for identical content', async () => {
    const fixture = createFixture();

    fixture.findLatest.mockResolvedValue(createDocument());

    const result = await fixture.service.ingest(createEntity());

    expect(result.outcome).toBe('unchanged');
    expect(result.revision).toBe(1);

    expect(fixture.upsert).toHaveBeenCalledOnce();

    expect(fixture.insertDraft).not.toHaveBeenCalled();
  });

  it('refreshes freshness without creating a revision', async () => {
    const fixture = createFixture();

    fixture.findLatest.mockResolvedValue(createDocument());

    const result = await fixture.service.ingest(createEntity(SECOND_TIMESTAMP));

    expect(result.outcome).toBe('unchanged');

    expect(fixture.upsert).toHaveBeenCalledWith(
      expect.objectContaining({
        sourceUpdatedAt: new Date(SECOND_TIMESTAMP),
      }),
    );

    expect(fixture.insertDraft).not.toHaveBeenCalled();
  });

  it('creates the next revision for changed content', async () => {
    const fixture = createFixture();

    fixture.findLatest.mockResolvedValue(createDocument(createEntity(), 3));

    const result = await fixture.service.ingest(
      createEntity(SECOND_TIMESTAMP, 'New clothing description'),
    );

    expect(result.outcome).toBe('created');
    expect(result.revision).toBe(4);

    expect(fixture.insertDraft).toHaveBeenCalledOnce();

    const inserted = fixture.insertDraft.mock.calls[0]?.[0];

    expect(inserted?.revision).toBe(4);

    expect(inserted?.content).toContain('New clothing description');
  });

  it('rejects an older source observation', async () => {
    const fixture = createFixture(createSource(SECOND_TIMESTAMP));

    const result = await fixture.service.ingest(createEntity());

    expect(result).toEqual({
      outcome: 'stale',
      sourceId: SOURCE_ID,
      documentId: null,
      revision: null,
    });

    expect(fixture.findLatest).not.toHaveBeenCalled();

    expect(fixture.upsert).not.toHaveBeenCalled();

    expect(fixture.insertDraft).not.toHaveBeenCalled();
  });

  it('rejects conflicting content at the same timestamp', async () => {
    const fixture = createFixture();

    fixture.findLatest.mockResolvedValue(createDocument());

    const result = await fixture.service.ingest(
      createEntity(FIRST_TIMESTAMP, 'Conflicting description'),
    );

    expect(result.outcome).toBe('conflict');

    expect(fixture.upsert).not.toHaveBeenCalled();

    expect(fixture.insertDraft).not.toHaveBeenCalled();
  });

  it('uses source freshness even when the document is older', async () => {
    const fixture = createFixture(createSource(SECOND_TIMESTAMP));

    fixture.findLatest.mockResolvedValue(createDocument(createEntity(FIRST_TIMESTAMP)));

    const result = await fixture.service.ingest(
      createEntity(SECOND_TIMESTAMP, 'Conflicting content'),
    );

    expect(result.outcome).toBe('conflict');

    expect(fixture.insertDraft).not.toHaveBeenCalled();
  });

  it('rejects conflicting status at the same timestamp', async () => {
    const fixture = createFixture({
      ...createSource(),
      status: 'deleted',
    });

    const result = await fixture.service.ingest(createEntity());

    expect(result.outcome).toBe('conflict');

    expect(fixture.findLatest).not.toHaveBeenCalled();

    expect(fixture.upsert).not.toHaveBeenCalled();
  });

  it('protects a document with a newer source timestamp', async () => {
    const fixture = createFixture();

    fixture.findLatest.mockResolvedValue(createDocument(createEntity(THIRD_TIMESTAMP)));

    const result = await fixture.service.ingest(createEntity(SECOND_TIMESTAMP));

    expect(result.outcome).toBe('stale');

    expect(fixture.insertDraft).not.toHaveBeenCalled();
  });

  it('does not expose an old current document on reactivation', async () => {
    const fixture = createFixture({
      ...createSource(),
      status: 'inactive',
    });

    fixture.findLatest.mockResolvedValue({
      ...createDocument(),
      isCurrent: true,
    });

    const result = await fixture.service.ingest(createEntity(SECOND_TIMESTAMP));

    expect(result.outcome).toBe('unchanged');

    expect(fixture.deactivateCurrent).toHaveBeenCalledWith(SOURCE_ID);

    expect(fixture.activateRevision).not.toHaveBeenCalled();
  });

  it('rejects a failed source upsert', async () => {
    const fixture = createFixture();

    fixture.upsert.mockResolvedValue(null);

    await expect(fixture.service.ingest(createEntity())).rejects.toThrow(
      'Knowledge source could not be updated',
    );

    expect(fixture.insertDraft).not.toHaveBeenCalled();
  });

  it('propagates a document insertion failure', async () => {
    const fixture = createFixture();

    const error = new Error('Simulated database write failure');

    fixture.insertDraft.mockRejectedValue(error);

    await expect(fixture.service.ingest(createEntity())).rejects.toBe(error);
  });

  it('rejects malformed source data before database access', async () => {
    const fixture = createFixture();

    const entity = createEntity();

    entity.externalId = 'invalid-id';

    await expect(fixture.service.ingest(entity)).rejects.toThrow(
      'Catalogue record could not be normalized',
    );

    expect(fixture.lock).not.toHaveBeenCalled();
  });
});
