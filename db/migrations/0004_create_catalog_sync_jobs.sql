CREATE TABLE knowledge.catalog_sync_jobs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    source_system TEXT NOT NULL DEFAULT 'taans'
        CHECK (source_system = 'taans'),

    status TEXT NOT NULL DEFAULT 'running'
        CHECK (
            status IN (
                'running',
                'completed',
                'partial',
                'failed'
            )
        ),

    product_limit INTEGER NOT NULL
        CHECK (product_limit BETWEEN 0 AND 100),

    category_limit INTEGER NOT NULL
        CHECK (category_limit BETWEEN 0 AND 100),

    selection_ready BOOLEAN NOT NULL DEFAULT FALSE,

    selected_product_count INTEGER NOT NULL DEFAULT 0
        CHECK (
            selected_product_count BETWEEN 0 AND product_limit
        ),

    selected_category_count INTEGER NOT NULL DEFAULT 0
        CHECK (
            selected_category_count BETWEEN 0 AND category_limit
        ),

    selected_count INTEGER GENERATED ALWAYS AS (
        selected_product_count + selected_category_count
    ) STORED,

    created_count INTEGER NOT NULL DEFAULT 0
        CHECK (created_count >= 0),

    unchanged_count INTEGER NOT NULL DEFAULT 0
        CHECK (unchanged_count >= 0),

    stale_count INTEGER NOT NULL DEFAULT 0
        CHECK (stale_count >= 0),

    conflict_count INTEGER NOT NULL DEFAULT 0
        CHECK (conflict_count >= 0),

    failed_count INTEGER NOT NULL DEFAULT 0
        CHECK (failed_count >= 0),

    processed_count INTEGER GENERATED ALWAYS AS (
        created_count
        + unchanged_count
        + stale_count
        + conflict_count
        + failed_count
    ) STORED,

    failure_code TEXT
        CHECK (
            failure_code IS NULL
            OR failure_code ~ '^[A-Z][A-Z0-9_]{0,63}$'
        ),

    started_at TIMESTAMPTZ NOT NULL
        DEFAULT CURRENT_TIMESTAMP,

    updated_at TIMESTAMPTZ NOT NULL
        DEFAULT CURRENT_TIMESTAMP,

    finished_at TIMESTAMPTZ,

    CONSTRAINT catalog_sync_jobs_nonempty_scope
        CHECK (product_limit + category_limit > 0),

    CONSTRAINT catalog_sync_jobs_valid_selection
        CHECK (
            selection_ready = TRUE
            OR selected_count = 0
        ),

    CONSTRAINT catalog_sync_jobs_valid_progress
        CHECK (
            processed_count <= selected_count
        ),

    CONSTRAINT catalog_sync_jobs_valid_lifecycle
        CHECK (
            (
                status = 'running'
                AND finished_at IS NULL
                AND failure_code IS NULL
            )
            OR
            (
                status = 'completed'
                AND finished_at IS NOT NULL
                AND failure_code IS NULL
                AND selection_ready = TRUE
                AND processed_count = selected_count
                AND conflict_count = 0
                AND failed_count = 0
            )
            OR
            (
                status = 'partial'
                AND finished_at IS NOT NULL
                AND failure_code IS NOT NULL
                AND (
                    created_count
                    + unchanged_count
                    + stale_count
                ) > 0
            )
            OR
            (
                status = 'failed'
                AND finished_at IS NOT NULL
                AND failure_code IS NOT NULL
                AND (
                    created_count
                    + unchanged_count
                    + stale_count
                ) = 0
            )
        )
);

CREATE INDEX catalog_sync_jobs_started_at_idx
ON knowledge.catalog_sync_jobs (
    started_at DESC,
    id DESC
);

CREATE INDEX catalog_sync_jobs_status_idx
ON knowledge.catalog_sync_jobs (
    status,
    started_at DESC
);
