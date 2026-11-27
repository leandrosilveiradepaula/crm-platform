-- CRM Platform: tables that the imported application uses but that the
-- source migration history never created (they existed only in the source's
-- hosted database). Without them a fresh database cannot reach the final
-- schema: later migrations (backfills, documents/sales orders repair, the
-- authoritative tenant RLS and the Service Desk module) abort.
--
-- Column sets follow the source application's services/types and its
-- synthetic QA schema (docs/ui/QA_SUPABASE_COMMERCIAL_SCHEMA.sql). They are a
-- reconstruction, not a production dump; see docs/handoff/DATABASE_BASELINE.md.
--
-- Every table is created tenant-scoped, with RLS enabled and no anon access.
-- Tenant policies and grants are finalized by
-- 20261026204500_crm_authoritative_tenant_rls.sql.

-- The source added profiles.organization_id manually (outside migrations).
-- Every tenant-scoped policy and the authoritative RLS migration depend on it.
ALTER TABLE public.profiles ADD COLUMN IF NOT EXISTS organization_id uuid;

CREATE TABLE IF NOT EXISTS public.leads (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid,
  name text, contact_name text, email text, phone text, mobile_phone text,
  company text, company_name text, cnpj text, position text,
  street text, neighborhood text, city text, state text, zip text, landline_phone text,
  status text DEFAULT 'Novo', source text, origin text, segment text,
  interest text, notes text, description text, value numeric DEFAULT 0,
  assigned_to uuid REFERENCES public.profiles(id),
  converted_account_id uuid REFERENCES public.accounts(id),
  converted_deal_id uuid REFERENCES public.deals(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid,
  entity_type text, entity_id uuid, category text DEFAULT 'outro',
  name text, file_name text, file_path text, file_type text, file_size bigint,
  description text,
  created_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.proposal_versions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid,
  proposal_id uuid NOT NULL REFERENCES public.proposals(id) ON DELETE CASCADE,
  version integer NOT NULL,
  content jsonb DEFAULT '{}'::jsonb,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.automations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid,
  name text NOT NULL, description text, type text,
  trigger_type text, trigger_config jsonb DEFAULT '{}'::jsonb,
  action_type text, action_config jsonb DEFAULT '{}'::jsonb,
  is_active boolean NOT NULL DEFAULT false,
  status text DEFAULT 'draft',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.automation_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid,
  automation_id uuid REFERENCES public.automations(id) ON DELETE CASCADE,
  status text, message text, result jsonb,
  created_at timestamptz DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.campaigns (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid,
  name text NOT NULL, description text, type text, status text,
  start_date date, end_date date, goal numeric DEFAULT 0, value numeric DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS public.deal_quotes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid,
  deal_id uuid REFERENCES public.deals(id) ON DELETE CASCADE,
  content jsonb DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

DO $platform_lockdown$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['leads','documents','proposal_versions','automations','automation_logs','campaigns','deal_quotes']
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', t);
  END LOOP;
END;
$platform_lockdown$;
