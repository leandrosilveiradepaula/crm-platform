-- SaaS step 2: companies as rows, sign-in attempt limits, admin-issued new
-- password links and a "sessions valid after" mark per person.
--
-- Additive. Every new table is server-only: RLS on, nothing for anon or
-- authenticated, and the service role gets only what the application needs.

-- 1. Organizations ------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.organizations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL CHECK (char_length(btrim(name)) BETWEEN 2 AND 120),
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  suspended_at timestamptz,
  suspended_reason text CHECK (suspended_reason IS NULL OR char_length(suspended_reason) <= 300),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT organizations_suspension_consistent CHECK ((status = 'suspended') = (suspended_at IS NOT NULL))
);

-- Companies that already exist only as an id on profiles and invitations.
INSERT INTO public.organizations (id, name)
SELECT DISTINCT found.organization_id, 'Organização ' || left(found.organization_id::text, 8)
FROM (
  SELECT organization_id FROM public.profiles WHERE organization_id IS NOT NULL
  UNION
  SELECT organization_id FROM public.invitations WHERE organization_id IS NOT NULL
) AS found
ON CONFLICT (id) DO NOTHING;

-- No foreign key from profiles or invitations: the two tables predate this one and many
-- fixtures name a company by id alone. A company without a row counts as active.

-- The first administrator of a new company is invited by the operator, not by a person.
ALTER TABLE public.invitations ALTER COLUMN invited_by DROP NOT NULL;

-- Sessions issued before this moment stop working (set when a password is reset or changed).
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS session_not_before timestamptz;

ALTER TABLE public.organizations ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.organizations FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON public.organizations TO service_role;

-- 2. Failed sign-in attempts --------------------------------------------------
-- One row per (bucket, keyed hash of the e-mail or address). Nothing readable is stored.
CREATE TABLE IF NOT EXISTS public.auth_attempts (
  bucket text NOT NULL CHECK (bucket ~ '^[a-z]+:[a-z]+$'),
  key_hash text NOT NULL CHECK (key_hash ~ '^[0-9a-f]{64}$'),
  failures integer NOT NULL DEFAULT 0 CHECK (failures >= 0),
  window_started_at timestamptz NOT NULL DEFAULT now(),
  locked_until timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (bucket, key_hash)
);
CREATE INDEX IF NOT EXISTS auth_attempts_updated_idx ON public.auth_attempts (updated_at);

ALTER TABLE public.auth_attempts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.auth_attempts FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.auth_attempts TO service_role;

-- Counts one failure and locks the key when the limit is reached. Atomic.
CREATE OR REPLACE FUNCTION public.register_auth_failure(
  p_bucket text, p_key_hash text, p_max integer, p_window_seconds integer, p_lock_seconds integer
) RETURNS timestamptz
LANGUAGE plpgsql
SET search_path = ''
AS $register$
DECLARE
  current_row public.auth_attempts;
BEGIN
  IF p_max < 1 OR p_window_seconds < 1 OR p_lock_seconds < 1 THEN
    RAISE EXCEPTION 'AUTH_ATTEMPT_LIMITS_INVALID';
  END IF;
  INSERT INTO public.auth_attempts AS a (bucket, key_hash, failures, window_started_at, updated_at)
  VALUES (p_bucket, p_key_hash, 1, now(), now())
  ON CONFLICT (bucket, key_hash) DO UPDATE SET
    failures = CASE WHEN a.window_started_at < now() - make_interval(secs => p_window_seconds) THEN 1 ELSE a.failures + 1 END,
    window_started_at = CASE WHEN a.window_started_at < now() - make_interval(secs => p_window_seconds) THEN now() ELSE a.window_started_at END,
    updated_at = now()
  RETURNING * INTO current_row;

  IF current_row.failures >= p_max THEN
    UPDATE public.auth_attempts
       SET locked_until = now() + make_interval(secs => p_lock_seconds), failures = 0, window_started_at = now(), updated_at = now()
     WHERE bucket = p_bucket AND key_hash = p_key_hash
     RETURNING locked_until INTO current_row.locked_until;
  END IF;
  RETURN current_row.locked_until;
END
$register$;

-- Until when a key is locked, or null.
CREATE OR REPLACE FUNCTION public.auth_locked_until(p_bucket text, p_key_hash text) RETURNS timestamptz
LANGUAGE sql STABLE
SET search_path = ''
AS $locked$
  SELECT locked_until FROM public.auth_attempts
  WHERE bucket = p_bucket AND key_hash = p_key_hash AND locked_until > now();
$locked$;

REVOKE ALL ON FUNCTION public.register_auth_failure(text, text, integer, integer, integer) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.auth_locked_until(text, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.register_auth_failure(text, text, integer, integer, integer) TO service_role;
GRANT EXECUTE ON FUNCTION public.auth_locked_until(text, text) TO service_role;

-- 3. New password links issued by an administrator --------------------------
CREATE TABLE IF NOT EXISTS public.password_reset_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL REFERENCES public.organizations (id),
  user_id uuid NOT NULL,
  token_hash text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  used_at timestamptz,
  revoked_at timestamptz,
  CONSTRAINT password_reset_tokens_expiry CHECK (expires_at > created_at)
);
CREATE INDEX IF NOT EXISTS password_reset_tokens_user_idx ON public.password_reset_tokens (organization_id, user_id);

ALTER TABLE public.password_reset_tokens ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.password_reset_tokens FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON public.password_reset_tokens TO service_role;
