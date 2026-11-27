-- CRM Platform: email_templates is used by the application but was never
-- created by the source migration history. It is created here, after the
-- historical tenant-policy loops, so that it never receives the legacy
-- user_metadata policy that the authoritative RLS migration rejects.
-- Access is service_role only (RLS on, no policies) until a tenant policy is
-- added deliberately. See docs/handoff/DATABASE_BASELINE.md.

CREATE TABLE IF NOT EXISTS public.email_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid,
  name text NOT NULL, subject text, body text, content text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

ALTER TABLE public.email_templates ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.email_templates FROM anon, authenticated;
GRANT ALL ON TABLE public.email_templates TO service_role;
