-- Attendance and rescheduling of appointments booked by the CRM.
-- attendance: whether the person came (attended) or missed (no_show),
-- marked by the team after the start time; attendance_at/by say when and
-- who. rescheduled_from links a new appointment to the one it replaced
-- (which is cancelled), so the history keeps both.

ALTER TABLE public.appointments
  ADD COLUMN IF NOT EXISTS attendance text,
  ADD COLUMN IF NOT EXISTS attendance_at timestamptz,
  ADD COLUMN IF NOT EXISTS attendance_by uuid,
  ADD COLUMN IF NOT EXISTS rescheduled_from uuid;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'appointments_attendance_check') THEN
    ALTER TABLE public.appointments
      ADD CONSTRAINT appointments_attendance_check CHECK (attendance IS NULL OR attendance = ANY (ARRAY['attended'::text, 'no_show'::text]));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'appointments_attendance_by_fkey') THEN
    ALTER TABLE public.appointments
      ADD CONSTRAINT appointments_attendance_by_fkey FOREIGN KEY (attendance_by) REFERENCES public.profiles(id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'appointments_rescheduled_from_fkey') THEN
    ALTER TABLE public.appointments
      ADD CONSTRAINT appointments_rescheduled_from_fkey FOREIGN KEY (rescheduled_from) REFERENCES public.appointments(id) ON DELETE SET NULL;
  END IF;
END $$;

COMMENT ON COLUMN public.appointments.attendance IS
  'Presença marcada pela equipe depois do horário: attended (veio) ou no_show (faltou).';
COMMENT ON COLUMN public.appointments.rescheduled_from IS
  'Agendamento que este substituiu ao remarcar (o anterior fica cancelado).';
