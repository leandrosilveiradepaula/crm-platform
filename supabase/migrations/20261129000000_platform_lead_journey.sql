-- Lead journey (Leads Kanban and lead drawer). Additive only; existing rows
-- keep NULL and the RLS of public.leads / public.activities applies unchanged.

-- Reason a lead left the funnel before converting (Kanban "lost" column).
-- Chosen from the organization funnel's reasons, validated by the application
-- (src/config/lead-funnel.ts).
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS lost_reason text;

-- Origin details: campaign attribution (UTM parameters, filled by hand or by a
-- future lead-ads integration) and the organization unit that serves the lead.
ALTER TABLE public.leads
  ADD COLUMN IF NOT EXISTS utm_source text,
  ADD COLUMN IF NOT EXISTS utm_medium text,
  ADD COLUMN IF NOT EXISTS utm_campaign text,
  ADD COLUMN IF NOT EXISTS utm_content text,
  ADD COLUMN IF NOT EXISTS unit text;

-- Tasks of a lead (lead drawer). Deleting a lead keeps its activities.
ALTER TABLE public.activities ADD COLUMN IF NOT EXISTS lead_id uuid;
DO $lead_fk$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'activities_lead_id_fkey') THEN
    ALTER TABLE public.activities
      ADD CONSTRAINT activities_lead_id_fkey FOREIGN KEY (lead_id) REFERENCES public.leads(id) ON DELETE SET NULL;
  END IF;
END;
$lead_fk$;
CREATE INDEX IF NOT EXISTS idx_activities_lead_id ON public.activities USING btree (lead_id);

COMMENT ON COLUMN public.leads.lost_reason IS
  'Motivo de saída do funil de leads (coluna perdida); NULL quando o lead não está perdido.';
COMMENT ON COLUMN public.leads.unit IS 'Unidade da organização que atende o lead (texto livre).';
COMMENT ON COLUMN public.activities.lead_id IS 'Lead ao qual a tarefa pertence (ficha do lead).';
