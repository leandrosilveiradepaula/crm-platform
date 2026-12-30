-- Offering a cancelled slot to the waiting list.
BEGIN;

-- What the person wants (structured, so the CRM can filter) and the consent to be told by WhatsApp.
ALTER TABLE public.waitlist_entries
    ADD COLUMN IF NOT EXISTS weekdays smallint[] NOT NULL DEFAULT '{}',
    ADD COLUMN IF NOT EXISTS periods text[] NOT NULL DEFAULT '{}',
    ADD COLUMN IF NOT EXISTS notify_consent_at timestamptz;
ALTER TABLE public.waitlist_entries
    ADD CONSTRAINT waitlist_entries_weekdays_check CHECK (weekdays <@ ARRAY[0, 1, 2, 3, 4, 5, 6]::smallint[] AND cardinality(weekdays) <= 7),
    ADD CONSTRAINT waitlist_entries_periods_check CHECK (periods <@ ARRAY['morning', 'afternoon', 'evening']::text[] AND cardinality(periods) <= 3);

-- A time that opened and that someone on the list fits. One row per professional and start.
CREATE TABLE public.waitlist_open_slots (
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL,
    professional_id text NOT NULL CHECK (char_length(professional_id) BETWEEN 1 AND 40),
    professional_name text NOT NULL CHECK (char_length(professional_name) BETWEEN 1 AND 80),
    service_id text CHECK (service_id IS NULL OR char_length(service_id) BETWEEN 1 AND 40),
    service_name text CHECK (service_name IS NULL OR char_length(service_name) BETWEEN 1 AND 80),
    starts_at timestamptz NOT NULL,
    ends_at timestamptz NOT NULL,
    -- The kind of session that was cancelled: whoever takes the time gets the same kind.
    modality text CHECK (modality IS NULL OR modality IN ('in_person', 'online')),
    place text CHECK (place IS NULL OR place IN ('clinic', 'professional_office')),
    status text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
    created_at timestamptz NOT NULL DEFAULT now(),
    closed_at timestamptz,
    CONSTRAINT waitlist_open_slots_pkey PRIMARY KEY (id),
    CONSTRAINT waitlist_open_slots_org_id UNIQUE (id, organization_id),
    CONSTRAINT waitlist_open_slots_time_check CHECK (ends_at > starts_at),
    CONSTRAINT waitlist_open_slots_once UNIQUE (organization_id, professional_id, starts_at)
);
CREATE INDEX waitlist_open_slots_open ON public.waitlist_open_slots (organization_id, starts_at) WHERE status = 'open';

-- One offer per slot and person. The status says what happened to it.
CREATE TABLE public.waitlist_offers (
    id uuid NOT NULL DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL,
    slot_id uuid NOT NULL,
    entry_id uuid NOT NULL,
    lead_id uuid NOT NULL,
    conversation_id uuid,
    status text NOT NULL DEFAULT 'sent' CHECK (status IN ('sent', 'accepted', 'filled', 'failed')),
    detail text CHECK (detail IS NULL OR char_length(detail) <= 200),
    created_by uuid,
    created_at timestamptz NOT NULL DEFAULT now(),
    answered_at timestamptz,
    CONSTRAINT waitlist_offers_pkey PRIMARY KEY (id),
    CONSTRAINT waitlist_offers_once UNIQUE (slot_id, entry_id),
    CONSTRAINT waitlist_offers_slot_fkey FOREIGN KEY (slot_id, organization_id) REFERENCES public.waitlist_open_slots (id, organization_id) ON DELETE CASCADE,
    CONSTRAINT waitlist_offers_entry_fkey FOREIGN KEY (entry_id) REFERENCES public.waitlist_entries (id) ON DELETE CASCADE,
    CONSTRAINT waitlist_offers_lead_fkey FOREIGN KEY (lead_id) REFERENCES public.leads (id) ON DELETE CASCADE,
    CONSTRAINT waitlist_offers_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.profiles (id) ON DELETE SET NULL
);
CREATE INDEX waitlist_offers_lead ON public.waitlist_offers (organization_id, lead_id, created_at DESC);
CREATE INDEX waitlist_offers_entry ON public.waitlist_offers (entry_id);
CREATE INDEX waitlist_offers_author ON public.waitlist_offers (created_by) WHERE created_by IS NOT NULL;

ALTER TABLE public.waitlist_open_slots ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.waitlist_offers ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.waitlist_open_slots, public.waitlist_offers FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON public.waitlist_open_slots, public.waitlist_offers TO service_role;

COMMIT;
