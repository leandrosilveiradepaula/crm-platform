-- Horários fechados pelo profissional ("fechar a agenda"): um período em que
-- o profissional não atende (motivo pessoal, férias, curso...). Vale nas duas
-- fontes da agenda: no CRM o período conta como ocupado; com o Clínica Total
-- as vagas lidas de lá são cortadas no CRM (nada é escrito no Clínica Total).
--   reason   = motivo da lista de Configurações → Agenda (opcional; a recepção vê).
--   note     = observação privada (só quem está ligado ao profissional vê).
--   conflicts = pacientes que já estavam marcados no período quando foi fechado:
--               a recepção é avisada em "Hoje" até marcar como resolvido.
-- Só o servidor lê e escreve (como appointment_series).

CREATE TABLE IF NOT EXISTS public.agenda_blocks (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  professional_id text NOT NULL,
  professional_name text NOT NULL,
  starts_at timestamptz NOT NULL,
  ends_at timestamptz NOT NULL,
  all_day boolean NOT NULL DEFAULT false,
  reason text,
  note text,
  conflicts jsonb NOT NULL DEFAULT '[]'::jsonb,
  conflicts_resolved_at timestamptz,
  conflicts_resolved_by uuid,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT agenda_blocks_pkey PRIMARY KEY (id),
  CONSTRAINT agenda_blocks_period_check CHECK (ends_at > starts_at AND ends_at - starts_at <= interval '366 days'),
  CONSTRAINT agenda_blocks_text_check CHECK (
    char_length(professional_id) BETWEEN 1 AND 40 AND char_length(professional_name) BETWEEN 1 AND 80
    AND (reason IS NULL OR char_length(reason) BETWEEN 1 AND 60)
    AND (note IS NULL OR char_length(note) BETWEEN 1 AND 300)),
  CONSTRAINT agenda_blocks_conflicts_check CHECK (jsonb_typeof(conflicts) = 'array'),
  CONSTRAINT agenda_blocks_organization_id_fkey FOREIGN KEY (organization_id) REFERENCES public.organizations(id) ON DELETE CASCADE,
  CONSTRAINT agenda_blocks_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.profiles(id) ON DELETE SET NULL,
  CONSTRAINT agenda_blocks_resolved_by_fkey FOREIGN KEY (conflicts_resolved_by) REFERENCES public.profiles(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_agenda_blocks_org_professional_period
  ON public.agenda_blocks USING btree (organization_id, professional_id, starts_at, ends_at);
CREATE INDEX IF NOT EXISTS idx_agenda_blocks_org_ends
  ON public.agenda_blocks USING btree (organization_id, ends_at);
CREATE INDEX IF NOT EXISTS idx_agenda_blocks_created_by
  ON public.agenda_blocks USING btree (created_by);
CREATE INDEX IF NOT EXISTS idx_agenda_blocks_resolved_by
  ON public.agenda_blocks USING btree (conflicts_resolved_by);

ALTER TABLE public.agenda_blocks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.agenda_blocks FROM anon;
REVOKE ALL ON TABLE public.agenda_blocks FROM authenticated;
GRANT ALL ON TABLE public.agenda_blocks TO service_role;

COMMENT ON TABLE public.agenda_blocks IS
  'Períodos em que o profissional fechou a agenda (não atende). Somem das vagas da recepção e da IA nas duas fontes da agenda.';
