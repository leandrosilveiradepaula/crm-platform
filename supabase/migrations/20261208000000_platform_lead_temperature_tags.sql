-- Temperature and tags of a person in the journey (Jornada): how warm the
-- contact is and short labels the team uses to group people. Both optional;
-- the list view of the journey filters and changes them in bulk.

ALTER TABLE public.leads
  ADD COLUMN IF NOT EXISTS temperature text,
  ADD COLUMN IF NOT EXISTS tags text[] NOT NULL DEFAULT '{}'::text[];

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leads_temperature_check') THEN
    ALTER TABLE public.leads
      ADD CONSTRAINT leads_temperature_check CHECK (temperature IS NULL OR temperature = ANY (ARRAY['hot'::text, 'warm'::text, 'cold'::text]));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'leads_tags_check') THEN
    ALTER TABLE public.leads
      ADD CONSTRAINT leads_tags_check CHECK (cardinality(tags) <= 8);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_leads_tags ON public.leads USING gin (tags);

COMMENT ON COLUMN public.leads.temperature IS 'Temperatura do contato: hot (quente), warm (morno) ou cold (frio).';
COMMENT ON COLUMN public.leads.tags IS 'Etiquetas curtas da equipe (até 8 por pessoa).';
