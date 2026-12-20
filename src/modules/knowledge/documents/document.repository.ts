import type { PostgresQueryExecutor } from '../../../integrations/postgres/postgres.transaction.js';

import { AppError } from '../../../shared/errors/app-error.js';
import { toKnowledgeDocument } from './document.mapper.js';

import type {
  CreateDocumentRevisionInput,
  DocumentRow,
  KnowledgeDocument,
} from './document.types.js';

const DOCUMENT_COLUMNS = `
  id,
  source_id,
  revision,
  title,
  content,
  content_hash,
  source_updated_at,
  metadata,
  is_current,
  created_at,
  updated_at
`;

export class DocumentRepository {
  constructor(private readonly executor: PostgresQueryExecutor) {}

  async insertDraft(input: CreateDocumentRevisionInput): Promise<KnowledgeDocument> {
    const result = await this.executor.query<DocumentRow>(
      `
        INSERT INTO knowledge.documents (
          source_id,
          revision,
          title,
          content,
          content_hash,
          source_updated_at,
          metadata,
          is_current
        )
        VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb, FALSE)

        RETURNING ${DOCUMENT_COLUMNS}
      `,
      [
        input.sourceId,
        input.revision,
        input.title,
        input.content,
        input.contentHash,
        input.sourceUpdatedAt,
        JSON.stringify(input.metadata),
      ],
    );

    const row = result.rows[0];

    if (!row) {
      throw new AppError('DATABASE_WRITE_FAILED', 500, 'Document revision could not be created');
    }

    return toKnowledgeDocument(row);
  }

  async findByIdForUpdate(id: string): Promise<KnowledgeDocument | null> {
    const result = await this.executor.query<DocumentRow>(
      `
        SELECT ${DOCUMENT_COLUMNS}
        FROM knowledge.documents
        WHERE id = $1
        FOR UPDATE
      `,
      [id],
    );

    const row = result.rows[0];

    return row ? toKnowledgeDocument(row) : null;
  }

  async findById(id: string): Promise<KnowledgeDocument | null> {
    const result = await this.executor.query<DocumentRow>(
      `
        SELECT ${DOCUMENT_COLUMNS}
        FROM knowledge.documents
        WHERE id = $1
      `,
      [id],
    );

    const row = result.rows[0];

    return row ? toKnowledgeDocument(row) : null;
  }

  async findCurrentBySourceId(sourceId: string): Promise<KnowledgeDocument | null> {
    const result = await this.executor.query<DocumentRow>(
      `
        SELECT ${DOCUMENT_COLUMNS}
        FROM knowledge.documents
        WHERE source_id = $1
          AND is_current = TRUE
      `,
      [sourceId],
    );

    const row = result.rows[0];

    return row ? toKnowledgeDocument(row) : null;
  }

  async findLatestBySourceId(sourceId: string): Promise<KnowledgeDocument | null> {
    const result = await this.executor.query<DocumentRow>(
      `
        SELECT ${DOCUMENT_COLUMNS}
        FROM knowledge.documents
        WHERE source_id = $1
        ORDER BY revision DESC
        LIMIT 1
      `,
      [sourceId],
    );

    const row = result.rows[0];

    return row ? toKnowledgeDocument(row) : null;
  }

  async findCurrentMatchingHash(
    sourceId: string,
    contentHash: string,
  ): Promise<KnowledgeDocument | null> {
    const result = await this.executor.query<DocumentRow>(
      `
        SELECT ${DOCUMENT_COLUMNS}
        FROM knowledge.documents
        WHERE source_id = $1
          AND content_hash = $2
          AND is_current = TRUE
      `,
      [sourceId, contentHash],
    );

    const row = result.rows[0];

    return row ? toKnowledgeDocument(row) : null;
  }

  async deactivateCurrent(sourceId: string): Promise<number> {
    const result = await this.executor.query(
      `
        UPDATE knowledge.documents
        SET
          is_current = FALSE,
          updated_at = CURRENT_TIMESTAMP
        WHERE source_id = $1
          AND is_current = TRUE
      `,
      [sourceId],
    );

    return result.rowCount ?? 0;
  }

  async activateRevision(sourceId: string, documentId: string): Promise<KnowledgeDocument | null> {
    const result = await this.executor.query<DocumentRow>(
      `
        UPDATE knowledge.documents
        SET
          is_current = TRUE,
          updated_at = CURRENT_TIMESTAMP
        WHERE id = $1
          AND source_id = $2

        RETURNING ${DOCUMENT_COLUMNS}
      `,
      [documentId, sourceId],
    );

    const row = result.rows[0];

    return row ? toKnowledgeDocument(row) : null;
  }
}
