-- Lead funnel: reason a lead left the funnel before converting (Kanban
-- "lost" column). Free text chosen from the organization funnel's reasons,
-- validated by the application (src/config/lead-funnel.ts). Additive only;
-- existing rows keep NULL. RLS of public.leads applies unchanged.
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS lost_reason text;

COMMENT ON COLUMN public.leads.lost_reason IS
  'Motivo de saída do funil de leads (coluna perdida); NULL quando o lead não está perdido.';
