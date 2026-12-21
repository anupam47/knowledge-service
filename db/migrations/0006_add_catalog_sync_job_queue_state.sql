ALTER TABLE knowledge.catalog_sync_jobs
    DROP CONSTRAINT catalog_sync_jobs_status_check,
    DROP CONSTRAINT catalog_sync_jobs_valid_lifecycle;

ALTER TABLE knowledge.catalog_sync_jobs
    ADD CONSTRAINT catalog_sync_jobs_status_check
        CHECK (
            status IN (
                'queued',
                'running',
                'completed',
                'partial',
                'failed'
            )
        ),

    ADD CONSTRAINT catalog_sync_jobs_valid_lifecycle
        CHECK (
            (
                status = 'queued'
                AND selection_ready = FALSE
                AND processed_count = 0
                AND finished_at IS NULL
                AND failure_code IS NULL
            )
            OR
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
        );
