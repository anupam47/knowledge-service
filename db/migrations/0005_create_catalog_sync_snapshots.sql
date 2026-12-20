CREATE TABLE knowledge.catalog_sync_snapshots (
    job_id UUID PRIMARY KEY
        REFERENCES knowledge.catalog_sync_jobs(id)
        ON DELETE RESTRICT,

    storage_provider TEXT NOT NULL DEFAULT 'local'
        CHECK (storage_provider = 'local'),

    storage_key TEXT NOT NULL UNIQUE,

    size_bytes INTEGER NOT NULL
        CHECK (
            size_bytes BETWEEN 1 AND 67108864
        ),

    sha256 TEXT NOT NULL
        CHECK (
            sha256 ~ '^[0-9a-f]{64}$'
        ),

    created_at TIMESTAMPTZ NOT NULL
        DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT catalog_sync_snapshots_valid_key
        CHECK (
            storage_key = job_id::text || '.json'
        )
);
