-- Waiting list of the agenda: people who want an earlier time, optionally
-- for one service and one professional, with a free-text preference
-- ("manhãs", "só sexta"). When a time opens (cancellation or reschedule)
-- the CRM shows who fits it; the team offers and books. An entry leaves the
-- list when the person books (status booked) or the team removes it.
-- Server-only table, like appointments: RLS on, no grants to anon or
-- authenticated, access through service_role keyed by organization.

CREATE TABLE IF NOT EXISTS public.waitlist_entries (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  lead_id uuid NOT NULL,
  service_id text,
  service_name text,
  professional_id text,
  professional_name text,
  preference text,
  status text NOT NULL DEFAULT 'waiting',
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  resolved_at timestamptz,
  CONSTRAINT waitlist_entries_pkey PRIMARY KEY (id),
  CONSTRAINT waitlist_entries_status_check CHECK (status = ANY (ARRAY['waiting'::text, 'booked'::text, 'removed'::text])),
  CONSTRAINT waitlist_entries_text_check CHECK (
    (service_id IS NULL OR char_length(service_id) BETWEEN 1 AND 40)
    AND (service_name IS NULL OR char_length(service_name) BETWEEN 1 AND 80)
    AND (professional_id IS NULL OR char_length(professional_id) BETWEEN 1 AND 40)
    AND (professional_name IS NULL OR char_length(professional_name) BETWEEN 1 AND 80)
    AND (preference IS NULL OR char_length(preference) <= 300)),
  CONSTRAINT waitlist_entries_lead_id_fkey FOREIGN KEY (lead_id) REFERENCES public.leads(id) ON DELETE CASCADE,
  CONSTRAINT waitlist_entries_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.profiles(id) ON DELETE SET NULL
);

-- One open entry per person.
CREATE UNIQUE INDEX IF NOT EXISTS uq_waitlist_entries_waiting_lead
  ON public.waitlist_entries USING btree (organization_id, lead_id) WHERE status = 'waiting';
CREATE INDEX IF NOT EXISTS idx_waitlist_entries_org_waiting
  ON public.waitlist_entries USING btree (organization_id, created_at) WHERE status = 'waiting';

ALTER TABLE public.waitlist_entries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.waitlist_entries FROM anon;
REVOKE ALL ON TABLE public.waitlist_entries FROM authenticated;
GRANT ALL ON TABLE public.waitlist_entries TO service_role;

COMMENT ON TABLE public.waitlist_entries IS
  'Lista de espera da agenda: quem quer um horário mais cedo; o CRM mostra quem cabe quando um horário abre.';
