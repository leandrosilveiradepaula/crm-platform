-- "Mudou para online": a patient who comes in person and has sessions in a
-- row online shows on "Hoje" until the team records why (a trip, an
-- illness...). The reason is kept on the first online session of that
-- streak, with an optional note, when and who recorded it. The reasons
-- themselves are edited in Configurações → Agenda → Avisos.
-- Server-only table: no grant changes (RLS on, no access for anon or
-- authenticated, as in 20261202000000).

ALTER TABLE public.appointments
  ADD COLUMN IF NOT EXISTS modality_change_reason text,
  ADD COLUMN IF NOT EXISTS modality_change_note text,
  ADD COLUMN IF NOT EXISTS modality_change_at timestamptz,
  ADD COLUMN IF NOT EXISTS modality_change_by uuid;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'appointments_modality_change_reason_check') THEN
    ALTER TABLE public.appointments
      ADD CONSTRAINT appointments_modality_change_reason_check CHECK (modality_change_reason IS NULL OR char_length(modality_change_reason) BETWEEN 1 AND 60);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'appointments_modality_change_note_check') THEN
    ALTER TABLE public.appointments
      ADD CONSTRAINT appointments_modality_change_note_check CHECK (modality_change_note IS NULL OR char_length(modality_change_note) BETWEEN 1 AND 300);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'appointments_modality_change_by_fkey') THEN
    ALTER TABLE public.appointments
      ADD CONSTRAINT appointments_modality_change_by_fkey FOREIGN KEY (modality_change_by) REFERENCES public.profiles(id) ON DELETE SET NULL;
  END IF;
END $$;

COMMENT ON COLUMN public.appointments.modality_change_reason IS
  'Por que o paciente que vinha presencial passou para online (registrado pela recepção na primeira sessão online da sequência).';
COMMENT ON COLUMN public.appointments.modality_change_note IS
  'Observação da recepção sobre a troca para online.';
