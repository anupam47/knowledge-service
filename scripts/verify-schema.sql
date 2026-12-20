\set ON_ERROR_STOP on

BEGIN;

DO $$
DECLARE
    v_source_id UUID;
    v_document_id UUID;
    v_chunk_id UUID;
    v_profile_id UUID;
    v_external_id TEXT;
    v_constraint TEXT;
BEGIN
    IF current_database() NOT IN (
        'knowledge_service_dev',
        'knowledge_service_ci'
    )
       OR current_user <> 'knowledge_app' THEN
        RAISE EXCEPTION 'Unexpected database or application role';
    END IF;

    v_external_id :=
        left(replace(gen_random_uuid()::text, '-', ''), 24);

    INSERT INTO knowledge.sources (
        entity_type,
        external_id
    )
    VALUES ('product', v_external_id)
    RETURNING id INTO v_source_id;

    -- 1. Duplicate source prevention

    BEGIN
        INSERT INTO knowledge.sources (
            entity_type,
            external_id
        )
        VALUES ('product', v_external_id);

        RAISE EXCEPTION 'Duplicate source was accepted';

    EXCEPTION WHEN unique_violation THEN
        RAISE NOTICE 'PASS: Duplicate source rejected';
    END;

    -- 2. Foreign key enforcement

    BEGIN
        INSERT INTO knowledge.documents (
            source_id,
            revision,
            title,
            content,
            content_hash
        )
        VALUES (
            gen_random_uuid(),
            1,
            'Orphan document',
            'Invalid source reference',
            repeat('a', 64)
        );

        RAISE EXCEPTION 'Orphan document was accepted';

    EXCEPTION WHEN foreign_key_violation THEN
        RAISE NOTICE 'PASS: Orphan document rejected';
    END;

    INSERT INTO knowledge.documents (
        source_id,
        revision,
        title,
        content,
        content_hash
    )
    VALUES (
        v_source_id,
        1,
        'Test document',
        'Test commerce knowledge',
        repeat('a', 64)
    )
    RETURNING id INTO v_document_id;

    -- 3. Maximum one current revision

    BEGIN
        INSERT INTO knowledge.documents (
            source_id,
            revision,
            title,
            content,
            content_hash,
            is_current
        )
        VALUES (
            v_source_id,
            2,
            'Duplicate current revision',
            'Updated content',
            repeat('b', 64),
            TRUE
        );

        RAISE EXCEPTION 'Two current revisions were accepted';

    EXCEPTION WHEN unique_violation THEN
        GET STACKED DIAGNOSTICS
            v_constraint = CONSTRAINT_NAME;

        IF v_constraint <> 'documents_one_current_revision_idx' THEN
            RAISE;
        END IF;

        RAISE NOTICE 'PASS: Multiple current revisions rejected';
    END;

    -- 4. Historical revisions are allowed

    INSERT INTO knowledge.documents (
        source_id,
        revision,
        title,
        content,
        content_hash,
        is_current
    )
    VALUES (
        v_source_id,
        2,
        'Historical revision',
        'Historical content',
        repeat('b', 64),
        FALSE
    );

    RAISE NOTICE 'PASS: Historical revision accepted';

    INSERT INTO knowledge.document_chunks (
        document_id,
        chunk_index,
        content,
        content_hash
    )
    VALUES (
        v_document_id,
        0,
        'First chunk',
        repeat('c', 64)
    )
    RETURNING id INTO v_chunk_id;

    -- 5. Duplicate chunk position prevention

    BEGIN
        INSERT INTO knowledge.document_chunks (
            document_id,
            chunk_index,
            content,
            content_hash
        )
        VALUES (
            v_document_id,
            0,
            'Duplicate chunk',
            repeat('d', 64)
        );

        RAISE EXCEPTION 'Duplicate chunk was accepted';

    EXCEPTION WHEN unique_violation THEN
        RAISE NOTICE 'PASS: Duplicate chunk position rejected';
    END;

    INSERT INTO knowledge.embedding_profiles (
        provider,
        model,
        dimensions
    )
    VALUES (
        'test',
        'integrity-' || gen_random_uuid()::text,
        3
    )
    RETURNING id INTO v_profile_id;

    -- 6. Incorrect vector dimension

    BEGIN
        INSERT INTO knowledge.chunk_embeddings (
            chunk_id,
            profile_id,
            dimensions,
            embedding
        )
        VALUES (
            v_chunk_id,
            v_profile_id,
            3,
            '[1,0]'::public.vector
        );

        RAISE EXCEPTION 'Incorrect vector dimension accepted';

    EXCEPTION WHEN check_violation THEN
        GET STACKED DIAGNOSTICS
            v_constraint = CONSTRAINT_NAME;

        IF v_constraint <> 'chunk_embeddings_dimensions_check' THEN
            RAISE;
        END IF;

        RAISE NOTICE 'PASS: Incorrect vector dimension rejected';
    END;

    -- 7. Profile dimension mismatch

    BEGIN
        INSERT INTO knowledge.chunk_embeddings (
            chunk_id,
            profile_id,
            dimensions,
            embedding
        )
        VALUES (
            v_chunk_id,
            v_profile_id,
            2,
            '[1,0]'::public.vector
        );

        RAISE EXCEPTION 'Profile dimension mismatch accepted';

    EXCEPTION WHEN foreign_key_violation THEN
        RAISE NOTICE 'PASS: Profile dimension mismatch rejected';
    END;

    -- 8. Zero vector prevention

    BEGIN
        INSERT INTO knowledge.chunk_embeddings (
            chunk_id,
            profile_id,
            dimensions,
            embedding
        )
        VALUES (
            v_chunk_id,
            v_profile_id,
            3,
            '[0,0,0]'::public.vector
        );

        RAISE EXCEPTION 'Zero vector was accepted';

    EXCEPTION WHEN check_violation THEN
        GET STACKED DIAGNOSTICS
            v_constraint = CONSTRAINT_NAME;

        IF v_constraint <> 'chunk_embeddings_nonzero_check' THEN
            RAISE;
        END IF;

        RAISE NOTICE 'PASS: Zero vector rejected';
    END;

    INSERT INTO knowledge.chunk_embeddings (
        chunk_id,
        profile_id,
        dimensions,
        embedding
    )
    VALUES (
        v_chunk_id,
        v_profile_id,
        3,
        '[1,0,0]'::public.vector
    );

    -- 9. Duplicate embedding prevention

    BEGIN
        INSERT INTO knowledge.chunk_embeddings (
            chunk_id,
            profile_id,
            dimensions,
            embedding
        )
        VALUES (
            v_chunk_id,
            v_profile_id,
            3,
            '[0,1,0]'::public.vector
        );

        RAISE EXCEPTION 'Duplicate embedding accepted';

    EXCEPTION WHEN unique_violation THEN
        RAISE NOTICE 'PASS: Duplicate embedding rejected';
    END;

    -- 10. Prevent deleting an active embedding profile

    BEGIN
        DELETE FROM knowledge.embedding_profiles
        WHERE id = v_profile_id;

        RAISE EXCEPTION 'Referenced embedding profile deleted';

    EXCEPTION WHEN foreign_key_violation THEN
        RAISE NOTICE 'PASS: Referenced embedding profile protected';
    END;

    -- 11. Application role schema modification protection

    BEGIN
        CREATE TABLE knowledge.schema_permission_probe (
            id INTEGER
        );

        RAISE EXCEPTION 'Application role created a table';

    EXCEPTION WHEN insufficient_privilege THEN
        RAISE NOTICE 'PASS: Application DDL rejected';
    END;

    -- 12. Migration history privacy

    BEGIN
        PERFORM 1
        FROM knowledge_migrations.schema_migrations;

        RAISE EXCEPTION 'Application accessed migration history';

    EXCEPTION WHEN insufficient_privilege THEN
        RAISE NOTICE 'PASS: Migration history access rejected';
    END;

    -- 13. Cascade deletion

    DELETE FROM knowledge.sources
    WHERE id = v_source_id;

    IF EXISTS (
        SELECT 1
        FROM knowledge.documents
        WHERE source_id = v_source_id
    ) OR EXISTS (
        SELECT 1
        FROM knowledge.document_chunks
        WHERE document_id = v_document_id
    ) OR EXISTS (
        SELECT 1
        FROM knowledge.chunk_embeddings
        WHERE chunk_id = v_chunk_id
    ) THEN
        RAISE EXCEPTION 'Cascade deletion failed';
    END IF;

    IF NOT EXISTS (
        SELECT 1
        FROM knowledge.embedding_profiles
        WHERE id = v_profile_id
    ) THEN
        RAISE EXCEPTION 'Embedding profile unexpectedly deleted';
    END IF;

    RAISE NOTICE 'PASS: Cascade deletion verified';
    RAISE NOTICE 'All 13 schema integrity scenarios passed';
END
$$;

ROLLBACK;
