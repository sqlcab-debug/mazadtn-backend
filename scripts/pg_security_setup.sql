-- =============================================================================
-- MazadTN PostgreSQL Security Setup
-- =============================================================================
--
-- Run this script as a PostgreSQL superuser (e.g., postgres) ONCE after
-- the database is created. It configures the principle of least privilege:
--
--   mazadtn_app       — read/write user for the application (no superuser)
--   mazadtn_readonly  — read-only user for reporting/analytics tools
--
-- Usage:
--   psql -h localhost -U postgres -f scripts/pg_security_setup.sql
--
-- Variables to replace before running:
--   <APP_PASSWORD>      — strong password for mazadtn_app
--   <READONLY_PASSWORD> — strong password for mazadtn_readonly
--   <DB_NAME>           — your database name (e.g., mazadtn)
--
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. Create application user (no superuser, no createdb, no createrole)
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'mazadtn_app') THEN
    CREATE ROLE mazadtn_app
      LOGIN
      PASSWORD '<APP_PASSWORD>'
      NOSUPERUSER
      NOCREATEDB
      NOCREATEROLE
      NOINHERIT
      CONNECTION LIMIT 50;
    RAISE NOTICE 'Created role: mazadtn_app';
  ELSE
    -- Update password if user already exists
    ALTER ROLE mazadtn_app PASSWORD '<APP_PASSWORD>';
    RAISE NOTICE 'Updated password for existing role: mazadtn_app';
  END IF;
END
$$;

-- ---------------------------------------------------------------------------
-- 2. Create read-only reporting user
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_catalog.pg_roles WHERE rolname = 'mazadtn_readonly') THEN
    CREATE ROLE mazadtn_readonly
      LOGIN
      PASSWORD '<READONLY_PASSWORD>'
      NOSUPERUSER
      NOCREATEDB
      NOCREATEROLE
      NOINHERIT
      CONNECTION LIMIT 10;
    RAISE NOTICE 'Created role: mazadtn_readonly';
  ELSE
    ALTER ROLE mazadtn_readonly PASSWORD '<READONLY_PASSWORD>';
    RAISE NOTICE 'Updated password for existing role: mazadtn_readonly';
  END IF;
END
$$;

-- ---------------------------------------------------------------------------
-- 3. Revoke dangerous default public schema permissions
--    (PostgreSQL grants USAGE + CREATE on public schema to PUBLIC by default)
-- ---------------------------------------------------------------------------
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
REVOKE ALL ON SCHEMA public FROM PUBLIC;

-- ---------------------------------------------------------------------------
-- 4. Grant schema access to application user
-- ---------------------------------------------------------------------------
-- Access to the mazadtn schema
GRANT USAGE ON SCHEMA mazadtn TO mazadtn_app;

-- Read/write on existing tables
GRANT SELECT, INSERT, UPDATE, DELETE
  ON ALL TABLES IN SCHEMA mazadtn
  TO mazadtn_app;

-- Execute on existing sequences (required for auto-increment/uuid_generate)
GRANT USAGE, SELECT
  ON ALL SEQUENCES IN SCHEMA mazadtn
  TO mazadtn_app;

-- Execute functions in the schema
GRANT EXECUTE
  ON ALL FUNCTIONS IN SCHEMA mazadtn
  TO mazadtn_app;

-- Apply the same permissions to FUTURE tables/sequences/functions
ALTER DEFAULT PRIVILEGES IN SCHEMA mazadtn
  GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO mazadtn_app;

ALTER DEFAULT PRIVILEGES IN SCHEMA mazadtn
  GRANT USAGE, SELECT ON SEQUENCES TO mazadtn_app;

ALTER DEFAULT PRIVILEGES IN SCHEMA mazadtn
  GRANT EXECUTE ON FUNCTIONS TO mazadtn_app;

-- ---------------------------------------------------------------------------
-- 5. Grant read-only access to reporting user
-- ---------------------------------------------------------------------------
GRANT USAGE ON SCHEMA mazadtn TO mazadtn_readonly;

GRANT SELECT ON ALL TABLES IN SCHEMA mazadtn TO mazadtn_readonly;

ALTER DEFAULT PRIVILEGES IN SCHEMA mazadtn
  GRANT SELECT ON TABLES TO mazadtn_readonly;

-- ---------------------------------------------------------------------------
-- 6. Revoke application user from public schema (belt-and-suspenders)
-- ---------------------------------------------------------------------------
REVOKE ALL ON SCHEMA public FROM mazadtn_app;
REVOKE ALL ON SCHEMA public FROM mazadtn_readonly;

-- ---------------------------------------------------------------------------
-- 7. Configure connection limits and security settings
-- ---------------------------------------------------------------------------

-- Set idle connection timeout (reclaim idle connections after 10 minutes)
ALTER ROLE mazadtn_app SET idle_in_transaction_session_timeout = '10min';
ALTER ROLE mazadtn_app SET statement_timeout = '30s';
ALTER ROLE mazadtn_app SET lock_timeout = '5s';

ALTER ROLE mazadtn_readonly SET idle_in_transaction_session_timeout = '5min';
ALTER ROLE mazadtn_readonly SET statement_timeout = '60s';
ALTER ROLE mazadtn_readonly SET default_transaction_read_only = 'on';

-- ---------------------------------------------------------------------------
-- 8. Row-Level Security (RLS) — placeholder
--    Enable on tables that require per-row access control.
--    Example: users table — each user sees only their own rows.
-- ---------------------------------------------------------------------------
-- ALTER TABLE mazadtn.users ENABLE ROW LEVEL SECURITY;
--
-- CREATE POLICY users_isolation ON mazadtn.users
--   USING (id = current_setting('app.current_user_id')::uuid);

-- ---------------------------------------------------------------------------
-- 9. Audit extensions (recommended)
-- ---------------------------------------------------------------------------
-- Install pg_audit for comprehensive query-level auditing:
-- CREATE EXTENSION IF NOT EXISTS pgaudit;
-- ALTER SYSTEM SET pgaudit.log = 'write,ddl';
-- SELECT pg_reload_conf();

-- ---------------------------------------------------------------------------
-- 10. Verification
-- ---------------------------------------------------------------------------
SELECT
  rolname,
  rolsuper,
  rolinherit,
  rolcreaterole,
  rolcreatedb,
  rolcanlogin,
  rolconnlimit
FROM pg_roles
WHERE rolname IN ('mazadtn_app', 'mazadtn_readonly')
ORDER BY rolname;

\echo ''
\echo 'Setup complete. Next steps:'
\echo '  1. Replace <APP_PASSWORD> and <READONLY_PASSWORD> before running in production.'
\echo '  2. Update DB_USER in your .env to mazadtn_app.'
\echo '  3. Configure pg_hba.conf to require scram-sha-256 or md5 authentication.'
\echo '  4. Enable SSL in postgresql.conf (ssl = on).'
\echo '  5. Run: SELECT pg_reload_conf(); after editing postgresql.conf.'
