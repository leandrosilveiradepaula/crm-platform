-- Why patients cancel, miss and stop coming. The cancellation reasons are
-- regrouped (from the patient, from the clinic or the professional,
-- dissatisfaction): three older reasons get their new names. Who cancelled
-- (a team member, the assistant on WhatsApp or the system) is kept, with
-- the patient's own words when the assistant asked for the reason (seen
-- only by administrators). A missed appointment can get a reason too.
-- Server-only table: no grant changes (RLS on, no access for anon or
-- authenticated, as in 20261202000000).

ALTER TABLE public.appointments
  ADD COLUMN IF NOT EXISTS cancel_note text,
  ADD COLUMN IF NOT EXISTS cancelled_by_type text,
  ADD COLUMN IF NOT EXISTS cancelled_by uuid,
  ADD COLUMN IF NOT EXISTS no_show_reason text;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'appointments_cancel_note_check') THEN
    ALTER TABLE public.appointments
      ADD CONSTRAINT appointments_cancel_note_check CHECK (cancel_note IS NULL OR char_length(cancel_note) BETWEEN 1 AND 300);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'appointments_cancelled_by_type_check') THEN
    ALTER TABLE public.appointments
      ADD CONSTRAINT appointments_cancelled_by_type_check CHECK (cancelled_by_type IS NULL OR cancelled_by_type = ANY (ARRAY['user'::text, 'agent'::text, 'system'::text]));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'appointments_cancelled_by_fkey') THEN
    ALTER TABLE public.appointments
      ADD CONSTRAINT appointments_cancelled_by_fkey FOREIGN KEY (cancelled_by) REFERENCES public.profiles(id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'appointments_no_show_reason_check') THEN
    ALTER TABLE public.appointments
      ADD CONSTRAINT appointments_no_show_reason_check CHECK (no_show_reason IS NULL OR char_length(no_show_reason) BETWEEN 1 AND 60);
  END IF;
END $$;

-- New names of three older reasons (same meaning).
UPDATE public.appointments SET cancel_reason = 'Dinheiro' WHERE cancel_reason = 'Valor';
UPDATE public.appointments SET cancel_reason = 'Trabalho ou horário' WHERE cancel_reason = 'Horário não serve mais';
UPDATE public.appointments SET cancel_reason = 'Saúde ou imprevisto' WHERE cancel_reason = 'Imprevisto ou saúde';

-- Patient history and the clinic-wide indicators read by organization and date.
CREATE INDEX IF NOT EXISTS idx_appointments_org_starts_all
  ON public.appointments USING btree (organization_id, starts_at);

COMMENT ON COLUMN public.appointments.cancel_note IS
  'O que o paciente disse ao cancelar pelo WhatsApp (assistente). Só administradores veem.';
COMMENT ON COLUMN public.appointments.cancelled_by_type IS
  'Quem cancelou: user (equipe), agent (assistente no WhatsApp) ou system (fim do horário fixo, pagamento).';
COMMENT ON COLUMN public.appointments.no_show_reason IS
  'Motivo da falta, registrado pela recepção depois do contato.';
