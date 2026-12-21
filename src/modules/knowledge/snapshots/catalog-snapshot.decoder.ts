import { z } from 'zod';

import { AppError } from '../../../shared/errors/app-error.js';

import { createDocumentContentHash } from '../ingestion/document-hash.js';

import type { NormalizedCatalogDocument } from '../ingestion/catalog-document.types.js';

const recordSchema = z
  .object({
    source: z
      .object({
        sourceSystem: z.literal('taans'),
        entityType: z.enum(['product', 'category']),
        externalId: z.string().regex(/^[0-9a-f]{24}$/u),
        status: z.literal('active'),
        sourceUpdatedAt: z.string().datetime(),
      })
      .strict(),

    title: z.string().trim().min(1),
    content: z.string().min(1),
    contentHash: z.string().regex(/^[0-9a-f]{64}$/u),

    metadata: z.record(z.string(), z.json()),
  })
  .strict();

const snapshotSchema = z
  .object({
    formatVersion: z.literal(1),
    scope: z.literal('selected_sample'),
    jobId: z.string().uuid(),
    sourceSystem: z.literal('taans'),
    capturedAt: z.string().datetime(),
    selectedProductCount: z.number().int().min(0).max(100),
    selectedCategoryCount: z.number().int().min(0).max(100),
    rejectedCount: z.number().int().min(0).max(200),
    records: z.array(recordSchema).max(200),
  })
  .strict();

function invalidSnapshot(): AppError {
  return new AppError('CATALOG_SNAPSHOT_INVALID', 500, 'Stored catalogue snapshot is invalid');
}

export function decodeCatalogSnapshot(bytes: Uint8Array, expectedJobId: string) {
  let input: unknown;

  try {
    input = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw invalidSnapshot();
  }

  const parsed = snapshotSchema.safeParse(input);

  if (!parsed.success) {
    throw invalidSnapshot();
  }

  const snapshot = parsed.data;

  if (
    snapshot.jobId !== expectedJobId ||
    snapshot.records.length + snapshot.rejectedCount !==
      snapshot.selectedProductCount + snapshot.selectedCategoryCount
  ) {
    throw invalidSnapshot();
  }

  const identities = new Set<string>();

  const documents: NormalizedCatalogDocument[] = [];

  let products = 0;
  let categories = 0;

  for (const record of snapshot.records) {
    const { source, title, content, metadata, contentHash } = record;

    const reference = [source.sourceSystem, source.entityType, source.externalId].join(':');

    if (
      identities.has(reference) ||
      metadata.sourceRef !== reference ||
      metadata.sourceSystem !== source.sourceSystem ||
      metadata.entityType !== source.entityType ||
      metadata.externalId !== source.externalId ||
      metadata.normalizerVersion !== 1
    ) {
      throw invalidSnapshot();
    }

    identities.add(reference);

    if (source.entityType === 'product') {
      products += 1;
    } else {
      categories += 1;
    }

    const calculatedHash = createDocumentContentHash({
      title,
      content,
      metadata,
    });

    if (calculatedHash !== contentHash) {
      throw invalidSnapshot();
    }

    const sourceUpdatedAt = new Date(source.sourceUpdatedAt);

    if (!Number.isFinite(sourceUpdatedAt.getTime())) {
      throw invalidSnapshot();
    }

    documents.push({
      source: {
        ...source,
        sourceUpdatedAt,
      },
      title,
      content,
      contentHash,
      metadata,
    });
  }

  if (products > snapshot.selectedProductCount || categories > snapshot.selectedCategoryCount) {
    throw invalidSnapshot();
  }

  return {
    documents,
    productCount: snapshot.selectedProductCount,
    categoryCount: snapshot.selectedCategoryCount,
    rejectedCount: snapshot.rejectedCount,
  };
}
