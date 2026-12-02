-- Why an appointment was cancelled, chosen by the team when cancelling
-- (Valor, Horário não serve mais, ...). Shown in the indicators. Null for
-- older cancellations, for the old time of a reschedule and when the team
-- did not say.

ALTER TABLE public.appointments
  ADD COLUMN IF NOT EXISTS cancel_reason text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'appointments_cancel_reason_check') THEN
    ALTER TABLE public.appointments
      ADD CONSTRAINT appointments_cancel_reason_check CHECK (cancel_reason IS NULL OR char_length(cancel_reason) BETWEEN 1 AND 60);
  END IF;
END $$;

COMMENT ON COLUMN public.appointments.cancel_reason IS
  'Motivo do cancelamento escolhido pela equipe; aparece nos indicadores.';
