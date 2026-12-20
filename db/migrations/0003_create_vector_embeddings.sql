
CREATE TABLE knowledge.embedding_profiles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),

    provider TEXT NOT NULL
        CHECK (length(btrim(provider)) > 0),

    model TEXT NOT NULL
        CHECK (length(btrim(model)) > 0),

    dimensions INTEGER NOT NULL
        CHECK (dimensions BETWEEN 1 AND 2000),

    configuration_version INTEGER NOT NULL DEFAULT 1
        CHECK (configuration_version > 0),

    configuration JSONB NOT NULL DEFAULT '{}'::jsonb
        CHECK (jsonb_typeof(configuration) = 'object'),

    created_at TIMESTAMPTZ NOT NULL
        DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT embedding_profiles_configuration_unique
        UNIQUE (
            provider,
            model,
            dimensions,
            configuration_version
        ),

    CONSTRAINT embedding_profiles_id_dimensions_unique
        UNIQUE (id, dimensions)
);


CREATE TABLE knowledge.chunk_embeddings (
    chunk_id UUID NOT NULL
        REFERENCES knowledge.document_chunks(id)
        ON DELETE CASCADE,

    profile_id UUID NOT NULL,

    dimensions INTEGER NOT NULL,

    embedding public.vector NOT NULL,

    created_at TIMESTAMPTZ NOT NULL
        DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT chunk_embeddings_pk
        PRIMARY KEY (chunk_id, profile_id),

    CONSTRAINT chunk_embeddings_profile_fk
        FOREIGN KEY (profile_id, dimensions)
        REFERENCES knowledge.embedding_profiles(id, dimensions)
        ON DELETE RESTRICT,

    CONSTRAINT chunk_embeddings_dimensions_check
        CHECK (public.vector_dims(embedding) = dimensions),

    CONSTRAINT chunk_embeddings_nonzero_check
        CHECK (public.vector_norm(embedding) > 0)
);


CREATE INDEX chunk_embeddings_profile_idx
ON knowledge.chunk_embeddings (profile_id, chunk_id);

