
CREATE TABLE knowledge.sources (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    source_system TEXT NOT NULL DEFAULT 'taans'
        CHECK (source_system = 'taans'),

    entity_type TEXT NOT NULL
        CHECK (entity_type IN ('product', 'category')),

    external_id TEXT NOT NULL
        CHECK (external_id ~ '^[0-9a-f]{24}$'),

    status TEXT NOT NULL DEFAULT 'active'
        CHECK (status IN ('active', 'inactive', 'deleted')),

    source_updated_at TIMESTAMPTZ,

    last_synced_at TIMESTAMPTZ NOT NULL
        DEFAULT CURRENT_TIMESTAMP,

    created_at TIMESTAMPTZ NOT NULL
        DEFAULT CURRENT_TIMESTAMP,

    updated_at TIMESTAMPTZ NOT NULL
        DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT sources_external_identity_unique
        UNIQUE (source_system, entity_type, external_id)
);


CREATE TABLE knowledge.documents (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    source_id UUID NOT NULL
        REFERENCES knowledge.sources(id)
        ON DELETE CASCADE,

    revision INTEGER NOT NULL
        CHECK (revision > 0),

    title TEXT NOT NULL
        CHECK (length(btrim(title)) > 0),

    content TEXT NOT NULL
        CHECK (length(btrim(content)) > 0),

    content_hash TEXT NOT NULL
        CHECK (content_hash ~ '^[0-9a-f]{64}$'),

    source_updated_at TIMESTAMPTZ,

    metadata JSONB NOT NULL DEFAULT '{}'::jsonb
        CHECK (jsonb_typeof(metadata) = 'object'),

    is_current BOOLEAN NOT NULL DEFAULT TRUE,

    created_at TIMESTAMPTZ NOT NULL
        DEFAULT CURRENT_TIMESTAMP,

    updated_at TIMESTAMPTZ NOT NULL
        DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT documents_source_revision_unique
        UNIQUE (source_id, revision)
);


CREATE UNIQUE INDEX documents_one_current_revision_idx
ON knowledge.documents (source_id)
WHERE is_current = TRUE;


CREATE TABLE knowledge.document_chunks (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    document_id UUID NOT NULL
        REFERENCES knowledge.documents(id)
        ON DELETE CASCADE,

    chunk_index INTEGER NOT NULL
        CHECK (chunk_index >= 0),

    content TEXT NOT NULL
        CHECK (length(btrim(content)) > 0),

    content_hash TEXT NOT NULL
        CHECK (content_hash ~ '^[0-9a-f]{64}$'),

    token_count INTEGER
        CHECK (token_count > 0),

    metadata JSONB NOT NULL DEFAULT '{}'::jsonb
        CHECK (jsonb_typeof(metadata) = 'object'),

    created_at TIMESTAMPTZ NOT NULL
        DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT document_chunks_position_unique
        UNIQUE (document_id, chunk_index)
);


CREATE INDEX sources_status_idx
ON knowledge.sources (source_system, entity_type, status);

