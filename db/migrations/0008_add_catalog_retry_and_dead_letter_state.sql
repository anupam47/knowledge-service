ALTER TABLE knowledge.catalog_sync_jobs
    ADD COLUMN attempt_number INTEGER NOT NULL DEFAULT 1
        CHECK (attempt_number BETWEEN 1 AND 3),

    ADD COLUMN retry_root_job_id UUID
        REFERENCES knowledge.catalog_sync_jobs(id)
        ON DELETE RESTRICT,

    ADD COLUMN retry_of_job_id UUID
        REFERENCES knowledge.catalog_sync_jobs(id)
        ON DELETE RESTRICT,

    ADD CONSTRAINT catalog_sync_jobs_retry_predecessor_unique
        UNIQUE (retry_of_job_id),

    ADD CONSTRAINT catalog_sync_jobs_root_attempt_unique
        UNIQUE (retry_root_job_id, attempt_number),

    ADD CONSTRAINT catalog_sync_jobs_valid_retry_lineage
        CHECK (
            (
                attempt_number = 1
                AND retry_root_job_id IS NULL
                AND retry_of_job_id IS NULL
            )
            OR
            (
                attempt_number > 1
                AND retry_root_job_id IS NOT NULL
                AND retry_of_job_id IS NOT NULL
                AND retry_root_job_id <> id
                AND retry_of_job_id <> id
            )
        );

CREATE TABLE knowledge.ingestion_dead_letters (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    consumer_group TEXT NOT NULL
        CHECK (
            length(btrim(consumer_group)) BETWEEN 1 AND 128
        ),

    source_topic TEXT NOT NULL
        CHECK (
            length(btrim(source_topic)) BETWEEN 1 AND 249
        ),

    source_partition INTEGER NOT NULL
        CHECK (source_partition >= 0),

    source_offset BIGINT NOT NULL
        CHECK (source_offset >= 0),

    event_id UUID,

    job_id UUID
        REFERENCES knowledge.catalog_sync_jobs(id)
        ON DELETE RESTRICT,

    failure_code TEXT NOT NULL
        CHECK (
            failure_code ~ '^[A-Z][A-Z0-9_]{0,63}$'
        ),

    created_at TIMESTAMPTZ NOT NULL
        DEFAULT CURRENT_TIMESTAMP,

    replayed_job_id UUID UNIQUE
        REFERENCES knowledge.catalog_sync_jobs(id)
        ON DELETE RESTRICT,

    replayed_at TIMESTAMPTZ,

    replayed_by TEXT
        CHECK (
            replayed_by IS NULL
            OR replayed_by ~ '^[0-9a-f]{24}$'
        ),

    CONSTRAINT ingestion_dead_letters_source_unique
        UNIQUE (
            consumer_group,
            source_topic,
            source_partition,
            source_offset
        ),

    CONSTRAINT ingestion_dead_letters_event_unique
        UNIQUE (consumer_group, event_id),

    CONSTRAINT ingestion_dead_letters_valid_replay
        CHECK (
            (
                replayed_job_id IS NULL
                AND replayed_at IS NULL
                AND replayed_by IS NULL
            )
            OR
            (
                job_id IS NOT NULL
                AND replayed_job_id IS NOT NULL
                AND replayed_job_id <> job_id
                AND replayed_at IS NOT NULL
                AND replayed_by IS NOT NULL
            )
        )
);
