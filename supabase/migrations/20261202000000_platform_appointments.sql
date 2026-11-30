-- Appointments booked from the CRM (team in the service inbox or the
-- assistant on WhatsApp). The official agenda is an external system reached
-- through a provider; this table keeps the CRM's record of what was booked
-- and the provider's reference. The simulated provider books only here, and
-- its rows are marked as such. Server-only table: RLS on, no grants to
-- anon/authenticated, access through service_role keyed by organization.

CREATE TABLE IF NOT EXISTS public.appointments (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  lead_id uuid,
  conversation_id uuid,
  provider text NOT NULL,
  external_id text NOT NULL,
  service_id text NOT NULL,
  service_name text NOT NULL,
  professional_id text NOT NULL,
  professional_name text NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'confirmed',
  booked_by_type text NOT NULL,
  booked_by uuid,
  cancelled_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT appointments_pkey PRIMARY KEY (id),
  CONSTRAINT appointments_provider_check CHECK (provider = ANY (ARRAY['simulated'::text])),
  CONSTRAINT appointments_status_check CHECK (status = ANY (ARRAY['confirmed'::text, 'cancelled'::text])),
  CONSTRAINT appointments_booked_by_type_check CHECK (booked_by_type = ANY (ARRAY['user'::text, 'agent'::text])),
  CONSTRAINT appointments_period_check CHECK (ends_at > starts_at),
  CONSTRAINT appointments_text_check CHECK (
    char_length(external_id) BETWEEN 1 AND 200 AND char_length(service_id) BETWEEN 1 AND 40
    AND char_length(professional_id) BETWEEN 1 AND 40 AND char_length(service_name) BETWEEN 1 AND 80
    AND char_length(professional_name) BETWEEN 1 AND 80),
  CONSTRAINT appointments_lead_id_fkey FOREIGN KEY (lead_id) REFERENCES public.leads(id) ON DELETE SET NULL,
  CONSTRAINT appointments_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.omnichannel_conversations(id) ON DELETE SET NULL,
  CONSTRAINT appointments_booked_by_fkey FOREIGN KEY (booked_by) REFERENCES public.profiles(id) ON DELETE SET NULL
);

-- One provider reference per organization, and one confirmed booking per
-- professional and start time (two people cannot take the same slot).
CREATE UNIQUE INDEX IF NOT EXISTS uq_appointments_external
  ON public.appointments USING btree (organization_id, provider, external_id);
CREATE UNIQUE INDEX IF NOT EXISTS uq_appointments_confirmed_slot
  ON public.appointments USING btree (organization_id, professional_id, starts_at) WHERE status = 'confirmed';
CREATE INDEX IF NOT EXISTS idx_appointments_org_lead
  ON public.appointments USING btree (organization_id, lead_id, starts_at);
CREATE INDEX IF NOT EXISTS idx_appointments_org_starts
  ON public.appointments USING btree (organization_id, starts_at) WHERE status = 'confirmed';

ALTER TABLE public.appointments ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.appointments FROM anon;
REVOKE ALL ON TABLE public.appointments FROM authenticated;
GRANT ALL ON TABLE public.appointments TO service_role;

COMMENT ON TABLE public.appointments IS
  'Agendamentos feitos pelo CRM (equipe ou assistente) com a referência da agenda oficial; o provedor simulado agenda só aqui.';
