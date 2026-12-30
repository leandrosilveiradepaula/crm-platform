-- SaaS hardening, step 1: the API database roles no longer touch tables.
--
-- Why: every server action reaches the database through the service role and
-- applies the role matrix itself. The user-scoped client is used only for
-- Supabase Auth calls and for a signed storage upload, never for a table. Yet
-- `authenticated` still held read/write grants on 32 old CRM tables (patients
-- live in `leads`), so any signed-in person could call the public API
-- directly and skip the role matrix of the screens. Row level security stays
-- on as a second wall, but no table is reachable by this role any more.
--
-- Additive: no table, policy or function is dropped or changed.

REVOKE ALL PRIVILEGES ON ALL TABLES IN SCHEMA public FROM authenticated, anon;
REVOKE ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public FROM authenticated, anon;

-- Tables and sequences created later must not give either API role anything.
-- Default privileges are kept per creating role: cover the role running this
-- migration and, on Supabase, the `postgres` role that owns the defaults.
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON TABLES FROM authenticated, anon;
ALTER DEFAULT PRIVILEGES IN SCHEMA public REVOKE ALL ON SEQUENCES FROM authenticated, anon;

DO $revoke_defaults$
BEGIN
  IF current_user <> 'postgres' AND EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'postgres') THEN
    BEGIN
      ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM authenticated, anon;
      ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON SEQUENCES FROM authenticated, anon;
    EXCEPTION WHEN insufficient_privilege THEN
      RAISE NOTICE 'default privileges of role postgres left as they are (insufficient privilege)';
    END;
  END IF;
END
$revoke_defaults$;
