CREATE TABLE knowledge.event_outbox (
    event_id UUID PRIMARY KEY,

    job_id UUID NOT NULL
        REFERENCES knowledge.catalog_sync_jobs(id)
        ON DELETE CASCADE,

    envelope JSONB NOT NULL,

    attempt_count INTEGER NOT NULL DEFAULT 0
        CHECK (attempt_count >= 0),

    available_at TIMESTAMPTZ NOT NULL
        DEFAULT CURRENT_TIMESTAMP,

    lease_token UUID,

    lease_expires_at TIMESTAMPTZ,

    published_at TIMESTAMPTZ,

    last_error_code TEXT
        CHECK (
            last_error_code IS NULL
            OR last_error_code ~ '^[A-Z][A-Z0-9_]{0,79}$'
        ),

    created_at TIMESTAMPTZ NOT NULL
        DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT event_outbox_envelope_check
        CHECK (
            jsonb_typeof(envelope) = 'object'
            AND (
                envelope ->> 'eventId'
                IS NOT DISTINCT FROM event_id::text
            )
            AND (
                envelope #>> '{payload,jobId}'
                IS NOT DISTINCT FROM job_id::text
            )
        ),

    CONSTRAINT event_outbox_lease_check
        CHECK (
            (lease_token IS NULL)
            = (lease_expires_at IS NULL)
        ),

    CONSTRAINT event_outbox_published_check
        CHECK (
            published_at IS NULL
            OR (
                lease_token IS NULL
                AND last_error_code IS NULL
            )
        )
);

CREATE INDEX event_outbox_pending_idx
ON knowledge.event_outbox (
    available_at,
    created_at,
    event_id
)
WHERE published_at IS NULL;

CREATE TABLE knowledge.processed_events (
    consumer_group TEXT NOT NULL
        CHECK (
            length(btrim(consumer_group)) BETWEEN 1 AND 128
        ),

    event_id UUID NOT NULL,

    job_id UUID NOT NULL
        REFERENCES knowledge.catalog_sync_jobs(id)
        ON DELETE CASCADE,

    processed_at TIMESTAMPTZ NOT NULL
        DEFAULT CURRENT_TIMESTAMP,

    PRIMARY KEY (consumer_group, event_id)
);
