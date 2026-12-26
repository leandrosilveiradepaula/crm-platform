-- Where an in-person session happens: the clinic's premises or the professional's own office.
-- Online sessions keep using appointments.modality; the payout percentage varies by service and place.
ALTER TABLE public.appointments ADD COLUMN IF NOT EXISTS place text;
ALTER TABLE public.appointments DROP CONSTRAINT IF EXISTS appointments_place_check;
ALTER TABLE public.appointments ADD CONSTRAINT appointments_place_check
  CHECK (place IS NULL OR place = ANY (ARRAY['clinic'::text, 'professional_office'::text]));
COMMENT ON COLUMN public.appointments.place IS 'Local do atendimento presencial: clinic (dependências da clínica) ou professional_office (consultório do profissional); vazio = clínica.';

ALTER TABLE public.appointment_series ADD COLUMN IF NOT EXISTS place text;
ALTER TABLE public.appointment_series DROP CONSTRAINT IF EXISTS appointment_series_place_check;
ALTER TABLE public.appointment_series ADD CONSTRAINT appointment_series_place_check
  CHECK (place IS NULL OR place = ANY (ARRAY['clinic'::text, 'professional_office'::text]));
