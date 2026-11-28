-- CRM Platform local QA only: tenant marker consumed by the synthetic
-- fixtures and the local Auth provisioner. Applied to a disposable local
-- Supabase AFTER the repository migrations (never to a hosted project).
BEGIN;
CREATE SCHEMA IF NOT EXISTS crm_qa_internal;
REVOKE ALL ON SCHEMA crm_qa_internal FROM PUBLIC, anon, authenticated;
CREATE TABLE IF NOT EXISTS crm_qa_internal.tenant_fixture (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  label text NOT NULL UNIQUE CHECK (length(label) BETWEEN 3 AND 100),
  created_at timestamptz NOT NULL DEFAULT now()
);
INSERT INTO crm_qa_internal.tenant_fixture(label)
VALUES ('CRM Infodive QA / fictitious-only')
ON CONFLICT (label) DO NOTHING;
COMMIT;
