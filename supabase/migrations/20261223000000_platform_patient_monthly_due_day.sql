-- Private preference only; no dates, charges, payments or scheduling are created.
-- The composite key prevents a service-role write from pairing a lead with a different tenant.
CREATE UNIQUE INDEX leads_id_organization_id_unique ON public.leads (id, organization_id);

CREATE TABLE public.patient_monthly_due_preferences (
    organization_id uuid NOT NULL,
    lead_id uuid NOT NULL,
    monthly_due_day numeric,
    PRIMARY KEY (organization_id, lead_id),
    CONSTRAINT patient_monthly_due_day_check CHECK (monthly_due_day IS NULL OR (monthly_due_day BETWEEN 1 AND 31 AND monthly_due_day = trunc(monthly_due_day))),
    CONSTRAINT patient_monthly_due_lead_fkey FOREIGN KEY (lead_id, organization_id)
        REFERENCES public.leads (id, organization_id) ON DELETE CASCADE ON UPDATE CASCADE
);
ALTER TABLE public.patient_monthly_due_preferences ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.patient_monthly_due_preferences FROM PUBLIC, anon, authenticated;
GRANT ALL ON TABLE public.patient_monthly_due_preferences TO service_role;
