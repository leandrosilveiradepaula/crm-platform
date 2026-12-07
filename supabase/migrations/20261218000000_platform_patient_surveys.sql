-- Pesquisa de satisfação dos pacientes: after an appointment the CRM sends a
-- link on WhatsApp; the patient rates the front desk, the administrative part
-- and the professional (1 to 5), how likely they are to recommend the clinic
-- (0 to 10) and may leave a comment. Ratings at or below the clinic's line
-- open an alert for administrators.
-- Server-only tables like appointments and session_notes: RLS on, no grants
-- to anon or authenticated. The public page reaches one survey by its random
-- token through the server; administrators read answers after the server
-- checks the role. Comments may mention health, so nobody else reads them.

CREATE TABLE IF NOT EXISTS public.patient_surveys (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  lead_id uuid,
  appointment_id uuid,
  conversation_id uuid,
  professional_id text,
  professional_name text,
  unit text,
  reason text NOT NULL,
  status text NOT NULL DEFAULT 'waiting',
  token text NOT NULL,
  questions jsonb NOT NULL DEFAULT '[]'::jsonb,
  nps_enabled boolean NOT NULL DEFAULT true,
  comment_enabled boolean NOT NULL DEFAULT true,
  scores jsonb NOT NULL DEFAULT '{}'::jsonb,
  nps smallint,
  comment text,
  send_note text,
  sent_at timestamptz,
  answered_at timestamptz,
  expires_at timestamptz NOT NULL,
  alert_status text,
  alert_handled_by uuid,
  alert_handled_at timestamptz,
  alert_note text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT patient_surveys_pkey PRIMARY KEY (id),
  CONSTRAINT patient_surveys_reason_check CHECK (reason = ANY (ARRAY['first'::text, 'periodic'::text, 'closing'::text, 'manual'::text])),
  CONSTRAINT patient_surveys_status_check CHECK (status = ANY (ARRAY['waiting'::text, 'sent'::text, 'answered'::text, 'expired'::text, 'cancelled'::text])),
  CONSTRAINT patient_surveys_token_check CHECK (token ~ '^[a-f0-9]{32}$'),
  CONSTRAINT patient_surveys_nps_check CHECK (nps IS NULL OR (nps BETWEEN 0 AND 10)),
  CONSTRAINT patient_surveys_alert_check CHECK (alert_status IS NULL OR alert_status = ANY (ARRAY['open'::text, 'handled'::text])),
  CONSTRAINT patient_surveys_answered_check CHECK (status <> 'answered' OR answered_at IS NOT NULL),
  CONSTRAINT patient_surveys_json_check CHECK (jsonb_typeof(questions) = 'array' AND jsonb_typeof(scores) = 'object'),
  CONSTRAINT patient_surveys_text_check CHECK (
    (professional_id IS NULL OR char_length(professional_id) <= 40)
    AND (professional_name IS NULL OR char_length(professional_name) <= 80)
    AND (unit IS NULL OR char_length(unit) <= 80)
    AND (comment IS NULL OR char_length(comment) <= 1000)
    AND (send_note IS NULL OR char_length(send_note) <= 300)
    AND (alert_note IS NULL OR char_length(alert_note) <= 500)),
  CONSTRAINT patient_surveys_lead_id_fkey FOREIGN KEY (lead_id) REFERENCES public.leads(id) ON DELETE CASCADE,
  CONSTRAINT patient_surveys_appointment_id_fkey FOREIGN KEY (appointment_id) REFERENCES public.appointments(id) ON DELETE SET NULL,
  CONSTRAINT patient_surveys_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.omnichannel_conversations(id) ON DELETE SET NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_patient_surveys_token ON public.patient_surveys USING btree (token);
-- One automatic survey per appointment, even when two scheduler runs overlap.
CREATE UNIQUE INDEX IF NOT EXISTS uq_patient_surveys_appointment
  ON public.patient_surveys USING btree (organization_id, appointment_id) WHERE appointment_id IS NOT NULL AND reason <> 'manual';
CREATE INDEX IF NOT EXISTS idx_patient_surveys_org_lead
  ON public.patient_surveys USING btree (organization_id, lead_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_patient_surveys_org_created
  ON public.patient_surveys USING btree (organization_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_patient_surveys_org_pending
  ON public.patient_surveys USING btree (organization_id, created_at) WHERE status IN ('waiting', 'sent');
CREATE INDEX IF NOT EXISTS idx_patient_surveys_org_alert
  ON public.patient_surveys USING btree (organization_id, answered_at DESC) WHERE alert_status = 'open';

ALTER TABLE public.patient_surveys ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.patient_surveys FROM anon;
REVOKE ALL ON TABLE public.patient_surveys FROM authenticated;
GRANT ALL ON TABLE public.patient_surveys TO service_role;

COMMENT ON TABLE public.patient_surveys IS
  'Pesquisa de satisfação: link enviado ao paciente, notas, recomendação e comentário. Só o servidor lê; respostas e comentários só para administradores.';

-- Patients who asked not to get surveys (from the page) or that the team marked.
CREATE TABLE IF NOT EXISTS public.patient_survey_opt_outs (
  organization_id uuid NOT NULL,
  lead_id uuid NOT NULL,
  source text NOT NULL DEFAULT 'patient',
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT patient_survey_opt_outs_pkey PRIMARY KEY (organization_id, lead_id),
  CONSTRAINT patient_survey_opt_outs_source_check CHECK (source = ANY (ARRAY['patient'::text, 'team'::text])),
  CONSTRAINT patient_survey_opt_outs_lead_id_fkey FOREIGN KEY (lead_id) REFERENCES public.leads(id) ON DELETE CASCADE
);

ALTER TABLE public.patient_survey_opt_outs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.patient_survey_opt_outs FROM anon;
REVOKE ALL ON TABLE public.patient_survey_opt_outs FROM authenticated;
GRANT ALL ON TABLE public.patient_survey_opt_outs TO service_role;

COMMENT ON TABLE public.patient_survey_opt_outs IS
  'Pacientes que não querem receber a pesquisa de satisfação (pedido do paciente ou marcado pela equipe).';

-- The AI's summary of each month's comments (without names), for administrators.
CREATE TABLE IF NOT EXISTS public.patient_survey_summaries (
  organization_id uuid NOT NULL,
  month text NOT NULL,
  summary text NOT NULL,
  comments integer NOT NULL DEFAULT 0,
  generated_by uuid,
  generated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT patient_survey_summaries_pkey PRIMARY KEY (organization_id, month),
  CONSTRAINT patient_survey_summaries_month_check CHECK (month ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  CONSTRAINT patient_survey_summaries_text_check CHECK (char_length(summary) BETWEEN 1 AND 6000 AND comments >= 0)
);

ALTER TABLE public.patient_survey_summaries ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.patient_survey_summaries FROM anon;
REVOKE ALL ON TABLE public.patient_survey_summaries FROM authenticated;
GRANT ALL ON TABLE public.patient_survey_summaries TO service_role;

COMMENT ON TABLE public.patient_survey_summaries IS
  'Resumo mensal dos comentários da pesquisa de satisfação, feito pela IA da organização, sem nomes. Só administradores.';
