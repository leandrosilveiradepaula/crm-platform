-- Lead journey history and a real lead owner.
--
-- lead_events records what happened to a lead: creation, each stage change
-- (from/to, exit reason), owner changes and conversion. Rows are written by
-- the server only (service_role, explicit organization filter) and never
-- updated; the table is server-only like the other platform tables.
--
-- leads.owner_id points the lead at a member of the organization. The legacy
-- free-text leads.owner stays for compatibility and is shown only when no
-- owner_id is set.

ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS owner_id uuid;
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leads_owner_id_fkey') THEN
    ALTER TABLE public.leads
      ADD CONSTRAINT leads_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES public.profiles(id) ON DELETE SET NULL;
  END IF;
END $$;
CREATE INDEX IF NOT EXISTS idx_leads_org_owner ON public.leads USING btree (organization_id, owner_id);

CREATE TABLE IF NOT EXISTS public.lead_events (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  lead_id uuid NOT NULL,
  kind text NOT NULL,
  from_status text,
  to_status text,
  lost_reason text,
  owner_id uuid,
  actor_type text NOT NULL DEFAULT 'user',
  actor_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT lead_events_kind_check CHECK (kind = ANY (ARRAY['created'::text, 'stage'::text, 'owner'::text, 'converted'::text])),
  CONSTRAINT lead_events_actor_type_check CHECK (actor_type = ANY (ARRAY['user'::text, 'agent'::text, 'integration'::text, 'system'::text])),
  CONSTRAINT lead_events_lead_id_fkey FOREIGN KEY (lead_id) REFERENCES public.leads(id) ON DELETE CASCADE,
  CONSTRAINT lead_events_owner_id_fkey FOREIGN KEY (owner_id) REFERENCES public.profiles(id) ON DELETE SET NULL,
  CONSTRAINT lead_events_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES public.profiles(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_lead_events_lead ON public.lead_events USING btree (organization_id, lead_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_lead_events_org_stage ON public.lead_events USING btree (organization_id, kind, created_at DESC);

ALTER TABLE public.lead_events ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.lead_events FROM anon;
REVOKE ALL ON TABLE public.lead_events FROM authenticated;
GRANT ALL ON TABLE public.lead_events TO service_role;

COMMENT ON TABLE public.lead_events IS
  'Histórico da jornada do lead: criação, mudanças de etapa, responsável e conversão, por organização.';
