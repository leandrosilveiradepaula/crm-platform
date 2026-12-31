-- Statement of a professional payout (demonstrativo do repasse): one frozen line per attended session, so the
-- Financeiro and the professional can check how the total was reached (date, service, place, base, percentage, value).
-- A line never carries the patient: only the session's date, service name, place and money.
--  * professional_payout_items: written only together with the payout (create_professional_payouts), never changed after.
--  * create_professional_payouts: inserts the payouts and their lines in one transaction, so a payout never exists
--    without the lines that explain it. A period that was already closed is kept as it was.
-- Server-only: RLS on, no access for anon/authenticated; the application enforces the permission.
BEGIN;

CREATE TABLE public.professional_payout_items (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL,
    payout_id uuid NOT NULL REFERENCES public.professional_payouts (id) ON DELETE CASCADE,
    -- The session may be removed later; the line stays because the payout total was built from it.
    appointment_id uuid REFERENCES public.appointments (id) ON DELETE SET NULL,
    starts_at timestamptz NOT NULL,
    service_name text NOT NULL DEFAULT '' CHECK (char_length(service_name) <= 120),
    place text NOT NULL CHECK (place IN ('clinic', 'office', 'online')),
    -- Null base, percentage and amount: the session had no registered value and is not part of the total.
    base_cents bigint CHECK (base_cents IS NULL OR base_cents >= 0),
    percent numeric(5, 2) CHECK (percent IS NULL OR percent BETWEEN 0 AND 100),
    amount_cents bigint CHECK (amount_cents IS NULL OR amount_cents >= 0),
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT professional_payout_items_priced_check CHECK ((base_cents IS NULL) = (amount_cents IS NULL) AND (base_cents IS NULL) = (percent IS NULL))
);
CREATE INDEX professional_payout_items_payout ON public.professional_payout_items (organization_id, payout_id, starts_at);
-- Index for the foreign key to appointments (deleting a session looks for its lines).
CREATE INDEX professional_payout_items_appointment ON public.professional_payout_items (appointment_id) WHERE appointment_id IS NOT NULL;
ALTER TABLE public.professional_payout_items ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.professional_payout_items FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT ON TABLE public.professional_payout_items TO service_role;

-- Inserts the payouts of one closing together with their lines. Lines are matched to a payout by professional,
-- coverage and period; a payout that already exists (the period was closed before) gets no new lines.
CREATE FUNCTION public.create_professional_payouts(p_org uuid, p_payouts jsonb, p_items jsonb)
RETURNS integer LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
    created integer;
BEGIN
    IF p_org IS NULL OR jsonb_typeof(p_payouts) IS DISTINCT FROM 'array' OR jsonb_typeof(p_items) IS DISTINCT FROM 'array'
        OR jsonb_array_length(p_payouts) > 500 OR jsonb_array_length(p_items) > 20000 THEN
        RAISE EXCEPTION 'INVALID_PAYOUT_BATCH';
    END IF;
    WITH inserted AS (
        INSERT INTO public.professional_payouts (organization_id, professional_id, professional_name, period_start, coverage,
            sessions_count, unpriced_count, base_cents, percent, amount_cents, invoice_due_on)
        SELECT p_org, x.professional_id, x.professional_name, x.period_start, x.coverage,
            x.sessions_count, x.unpriced_count, x.base_cents, x.percent, x.amount_cents, x.invoice_due_on
        FROM jsonb_to_recordset(p_payouts) AS x(professional_id text, professional_name text, period_start date, coverage text,
            sessions_count integer, unpriced_count integer, base_cents bigint, percent numeric, amount_cents bigint, invoice_due_on date)
        ON CONFLICT (organization_id, professional_id, period_start, coverage) DO NOTHING
        RETURNING id, professional_id, period_start, coverage
    ), lines AS (
        INSERT INTO public.professional_payout_items (organization_id, payout_id, appointment_id, starts_at, service_name, place,
            base_cents, percent, amount_cents)
        SELECT p_org, inserted.id, i.appointment_id, i.starts_at, COALESCE(left(i.service_name, 120), ''), i.place,
            i.base_cents, i.percent, i.amount_cents
        FROM inserted
        JOIN jsonb_to_recordset(p_items) AS i(professional_id text, coverage text, period_start date, appointment_id uuid, starts_at timestamptz,
            service_name text, place text, base_cents bigint, percent numeric, amount_cents bigint)
            ON i.professional_id = inserted.professional_id AND i.coverage = inserted.coverage AND i.period_start = inserted.period_start
        RETURNING 1
    )
    SELECT count(*) INTO created FROM inserted;
    RETURN created;
END;
$$;
REVOKE ALL ON FUNCTION public.create_professional_payouts(uuid, jsonb, jsonb) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.create_professional_payouts(uuid, jsonb, jsonb) TO service_role;

-- The new foreign keys point at tables of the same company only (same rule as every other table).
SELECT public.guard_same_organization_references();

COMMIT;
