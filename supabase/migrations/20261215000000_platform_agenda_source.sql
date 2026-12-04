-- Official agenda source and the details of each appointment.
-- The CRM agenda ('crm') becomes an official agenda kept in this table, next
-- to the simulated one used for tests; the Clínica Total ('clinica_total')
-- joins as an external agenda once its API is connected (rows then carry its
-- reference in external_id). Each appointment may say whether it is online
-- or in person, and in which unit.

ALTER TABLE public.appointments DROP CONSTRAINT IF EXISTS appointments_provider_check;
ALTER TABLE public.appointments ADD CONSTRAINT appointments_provider_check
  CHECK (provider = ANY (ARRAY['simulated'::text, 'crm'::text, 'clinica_total'::text]));

ALTER TABLE public.appointments ADD COLUMN IF NOT EXISTS modality text;
ALTER TABLE public.appointments ADD COLUMN IF NOT EXISTS unit text;

ALTER TABLE public.appointments DROP CONSTRAINT IF EXISTS appointments_modality_check;
ALTER TABLE public.appointments ADD CONSTRAINT appointments_modality_check
  CHECK (modality IS NULL OR modality = ANY (ARRAY['in_person'::text, 'online'::text]));
ALTER TABLE public.appointments DROP CONSTRAINT IF EXISTS appointments_unit_check;
ALTER TABLE public.appointments ADD CONSTRAINT appointments_unit_check
  CHECK (unit IS NULL OR char_length(unit) BETWEEN 1 AND 80);

-- "Minha agenda" reads one professional's day.
CREATE INDEX IF NOT EXISTS idx_appointments_org_professional_starts
  ON public.appointments USING btree (organization_id, professional_id, starts_at);

COMMENT ON COLUMN public.appointments.modality IS 'Online (online) ou presencial (in_person); vazio quando não informado.';
COMMENT ON COLUMN public.appointments.unit IS 'Unidade do atendimento (nomes de Agente de IA → Unidades); vazio quando não informado.';

-- Fixed weekly times ("toda terça às 16h"). Most patients keep the same time
-- every week: a series books its dates ahead as ordinary appointments. A
-- cancelled date leaves a one-off hole (offered as "vaga só nesta data"),
-- ending the series frees the time every week. Server-only, like appointments.
CREATE TABLE IF NOT EXISTS public.appointment_series (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  lead_id uuid,
  provider text NOT NULL,
  service_id text NOT NULL,
  service_name text NOT NULL,
  professional_id text NOT NULL,
  professional_name text NOT NULL,
  weekday smallint NOT NULL,
  start_time text NOT NULL,
  duration_minutes integer NOT NULL,
  modality text,
  unit text,
  starts_on date NOT NULL,
  ends_on date,
  booked_until date,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT appointment_series_pkey PRIMARY KEY (id),
  CONSTRAINT appointment_series_provider_check CHECK (provider = ANY (ARRAY['simulated'::text, 'crm'::text])),
  CONSTRAINT appointment_series_weekday_check CHECK (weekday BETWEEN 0 AND 6),
  CONSTRAINT appointment_series_time_check CHECK (start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  CONSTRAINT appointment_series_duration_check CHECK (duration_minutes BETWEEN 5 AND 480),
  CONSTRAINT appointment_series_modality_check CHECK (modality IS NULL OR modality = ANY (ARRAY['in_person'::text, 'online'::text])),
  CONSTRAINT appointment_series_period_check CHECK (ends_on IS NULL OR ends_on >= starts_on),
  CONSTRAINT appointment_series_text_check CHECK (
    char_length(service_id) BETWEEN 1 AND 40 AND char_length(professional_id) BETWEEN 1 AND 40
    AND char_length(service_name) BETWEEN 1 AND 80 AND char_length(professional_name) BETWEEN 1 AND 80
    AND (unit IS NULL OR char_length(unit) BETWEEN 1 AND 80)),
  CONSTRAINT appointment_series_lead_id_fkey FOREIGN KEY (lead_id) REFERENCES public.leads(id) ON DELETE CASCADE,
  CONSTRAINT appointment_series_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.profiles(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_appointment_series_org_professional
  ON public.appointment_series USING btree (organization_id, professional_id, weekday);
CREATE INDEX IF NOT EXISTS idx_appointment_series_org_lead
  ON public.appointment_series USING btree (organization_id, lead_id);
CREATE INDEX IF NOT EXISTS idx_appointment_series_created_by
  ON public.appointment_series USING btree (created_by);

ALTER TABLE public.appointment_series ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.appointment_series FROM anon;
REVOKE ALL ON TABLE public.appointment_series FROM authenticated;
GRANT ALL ON TABLE public.appointment_series TO service_role;

COMMENT ON TABLE public.appointment_series IS
  'Horário fixo semanal de um paciente com um profissional; as datas são agendadas à frente em appointments.';

ALTER TABLE public.appointments ADD COLUMN IF NOT EXISTS series_id uuid;
ALTER TABLE public.appointments DROP CONSTRAINT IF EXISTS appointments_series_id_fkey;
ALTER TABLE public.appointments ADD CONSTRAINT appointments_series_id_fkey
  FOREIGN KEY (series_id) REFERENCES public.appointment_series(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_appointments_series
  ON public.appointments USING btree (series_id, starts_at);
