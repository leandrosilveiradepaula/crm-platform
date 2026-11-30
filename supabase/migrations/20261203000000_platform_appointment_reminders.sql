-- Reminder before an appointment and the contact's confirmation. A reminder
-- is claimed (reminder_sent_at set) before it is sent, so two scheduler runs
-- never send it twice; reminder_status says how it went.

ALTER TABLE public.appointments
  ADD COLUMN IF NOT EXISTS reminder_sent_at timestamptz,
  ADD COLUMN IF NOT EXISTS reminder_status text,
  ADD COLUMN IF NOT EXISTS reminder_note text,
  ADD COLUMN IF NOT EXISTS contact_confirmed_at timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'appointments_reminder_status_check') THEN
    ALTER TABLE public.appointments
      ADD CONSTRAINT appointments_reminder_status_check CHECK (reminder_status IS NULL OR reminder_status = ANY (ARRAY['sending'::text, 'sent'::text, 'failed'::text]));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'appointments_reminder_note_check') THEN
    ALTER TABLE public.appointments
      ADD CONSTRAINT appointments_reminder_note_check CHECK (reminder_note IS NULL OR char_length(reminder_note) <= 300);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_appointments_reminder_due
  ON public.appointments USING btree (starts_at) WHERE status = 'confirmed' AND reminder_sent_at IS NULL;

COMMENT ON COLUMN public.appointments.reminder_status IS
  'Lembrete antes do horário: sending (reservado), sent ou failed (com o motivo em reminder_note).';
COMMENT ON COLUMN public.appointments.contact_confirmed_at IS
  'Quando o contato confirmou presença respondendo ao lembrete.';
