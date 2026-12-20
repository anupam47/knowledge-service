\set ON_ERROR_STOP on

\set bootstrap_database knowledge_service_dev
\getenv bootstrap_database KNOWLEDGE_BOOTSTRAP_DATABASE

\getenv migrator_password KNOWLEDGE_MIGRATOR_PASSWORD
\getenv app_password KNOWLEDGE_APP_PASSWORD

BEGIN;

SELECT set_config(
    'knowledge.bootstrap_database',
    :'bootstrap_database',
    true
);

DO $$
BEGIN
    IF current_database() <> current_setting('knowledge.bootstrap_database')
       OR current_database() NOT IN (
           'knowledge_service_dev',
           'knowledge_service_ci'
       )
       OR current_user <> 'knowledge_admin' THEN
        RAISE EXCEPTION 'Unexpected database or administrator';
    END IF;
END
$$;

SET LOCAL password_encryption = 'scram-sha-256';

-- Create login roles only if they do not exist.

SELECT 'CREATE ROLE knowledge_migrator'
WHERE NOT EXISTS (
    SELECT 1 FROM pg_roles WHERE rolname = 'knowledge_migrator'
)
\gexec

SELECT 'CREATE ROLE knowledge_app'
WHERE NOT EXISTS (
    SELECT 1 FROM pg_roles WHERE rolname = 'knowledge_app'
)
\gexec

-- Configure restricted login roles.

ALTER ROLE knowledge_migrator
    LOGIN
    NOSUPERUSER
    NOCREATEDB
    NOCREATEROLE
    NOINHERIT
    NOREPLICATION
    NOBYPASSRLS
    PASSWORD :'migrator_password';

ALTER ROLE knowledge_app
    LOGIN
    NOSUPERUSER
    NOCREATEDB
    NOCREATEROLE
    NOINHERIT
    NOREPLICATION
    NOBYPASSRLS
    PASSWORD :'app_password';

-- Restrict access to the selected development or CI database.

REVOKE ALL ON DATABASE :"bootstrap_database" FROM PUBLIC;

GRANT CONNECT ON DATABASE :"bootstrap_database"
TO knowledge_migrator, knowledge_app;

REVOKE CREATE ON SCHEMA public FROM PUBLIC;

-- Vector extension remains administered by knowledge_admin.

CREATE EXTENSION IF NOT EXISTS vector WITH SCHEMA public;

GRANT USAGE ON SCHEMA public
TO knowledge_migrator, knowledge_app;

-- Separate application data and migration metadata.

CREATE SCHEMA IF NOT EXISTS knowledge
AUTHORIZATION knowledge_migrator;

CREATE SCHEMA IF NOT EXISTS knowledge_migrations
AUTHORIZATION knowledge_migrator;

REVOKE ALL ON SCHEMA knowledge
FROM PUBLIC, knowledge_app;

REVOKE ALL ON SCHEMA knowledge_migrations
FROM PUBLIC, knowledge_app;

GRANT USAGE ON SCHEMA knowledge TO knowledge_app;

-- Permissions for existing application tables and sequences.

GRANT SELECT, INSERT, UPDATE, DELETE
ON ALL TABLES IN SCHEMA knowledge
TO knowledge_app;

GRANT USAGE, SELECT
ON ALL SEQUENCES IN SCHEMA knowledge
TO knowledge_app;

-- Permissions for future objects created by the migrator.

ALTER DEFAULT PRIVILEGES
FOR ROLE knowledge_migrator
IN SCHEMA knowledge
GRANT SELECT, INSERT, UPDATE, DELETE
ON TABLES TO knowledge_app;

ALTER DEFAULT PRIVILEGES
FOR ROLE knowledge_migrator
IN SCHEMA knowledge
GRANT USAGE, SELECT
ON SEQUENCES TO knowledge_app;

-- Database-specific schema resolution.

ALTER ROLE knowledge_migrator
IN DATABASE :"bootstrap_database"
SET search_path TO knowledge, public;

ALTER ROLE knowledge_app
IN DATABASE :"bootstrap_database"
SET search_path TO knowledge, public;

COMMIT;
