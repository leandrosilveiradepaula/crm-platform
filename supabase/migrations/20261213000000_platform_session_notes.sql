-- Anotações de atendimento: after a session, the professional sends an audio
-- to the organization's WhatsApp; the CRM keeps the audio (private bucket),
-- transcribes it and saves the text on the patient's record, with the date
-- and the professional. When the patient is not clear, the CRM asks the
-- professional first (status pending, options asked in `options`).
-- Health data: server-only table like appointments (RLS on, no grants to
-- anon or authenticated, access through service_role keyed by organization
-- after the server checks who may read clinical notes).

CREATE TABLE IF NOT EXISTS public.session_notes (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  lead_id uuid,
  conversation_id uuid,
  appointment_id uuid,
  professional_id text NOT NULL,
  professional_name text NOT NULL,
  source text NOT NULL DEFAULT 'whatsapp',
  message_external_id text NOT NULL,
  status text NOT NULL DEFAULT 'processing',
  transcript text,
  transcription_status text,
  audio_path text,
  audio_mime text,
  options jsonb NOT NULL DEFAULT '[]'::jsonb,
  session_date date,
  received_at timestamptz NOT NULL DEFAULT now(),
  saved_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT session_notes_pkey PRIMARY KEY (id),
  CONSTRAINT session_notes_status_check CHECK (status = ANY (ARRAY['processing'::text, 'pending'::text, 'saved'::text, 'discarded'::text])),
  CONSTRAINT session_notes_source_check CHECK (source = ANY (ARRAY['whatsapp'::text, 'simulator'::text])),
  CONSTRAINT session_notes_transcription_check CHECK (transcription_status IS NULL
    OR transcription_status = ANY (ARRAY['done'::text, 'failed'::text, 'unavailable'::text, 'simulated'::text])),
  CONSTRAINT session_notes_saved_lead_check CHECK (status <> 'saved' OR lead_id IS NOT NULL),
  CONSTRAINT session_notes_text_check CHECK (
    char_length(professional_id) BETWEEN 1 AND 40
    AND char_length(professional_name) BETWEEN 1 AND 80
    AND char_length(message_external_id) BETWEEN 1 AND 200
    AND (transcript IS NULL OR char_length(transcript) <= 20000)
    AND (audio_path IS NULL OR char_length(audio_path) <= 300)
    AND (audio_mime IS NULL OR char_length(audio_mime) <= 100)),
  CONSTRAINT session_notes_lead_id_fkey FOREIGN KEY (lead_id) REFERENCES public.leads(id) ON DELETE CASCADE,
  CONSTRAINT session_notes_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.omnichannel_conversations(id) ON DELETE SET NULL,
  CONSTRAINT session_notes_appointment_id_fkey FOREIGN KEY (appointment_id) REFERENCES public.appointments(id) ON DELETE SET NULL
);

-- The same WhatsApp message is stored once, even when Meta delivers it twice.
CREATE UNIQUE INDEX IF NOT EXISTS uq_session_notes_message
  ON public.session_notes USING btree (organization_id, message_external_id);
CREATE INDEX IF NOT EXISTS idx_session_notes_org_lead
  ON public.session_notes USING btree (organization_id, lead_id, session_date DESC) WHERE status = 'saved';
CREATE INDEX IF NOT EXISTS idx_session_notes_org_conversation_open
  ON public.session_notes USING btree (organization_id, conversation_id, received_at) WHERE status IN ('processing', 'pending');

ALTER TABLE public.session_notes ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.session_notes FROM anon;
REVOKE ALL ON TABLE public.session_notes FROM authenticated;
GRANT ALL ON TABLE public.session_notes TO service_role;

COMMENT ON TABLE public.session_notes IS
  'Anotações de atendimento ditadas pelo profissional no WhatsApp: áudio guardado, transcrição e paciente. Dado de saúde: só o servidor lê, depois de conferir a permissão.';

-- Private bucket for the original audio, without policies: only the server
-- reads it (short signed links after the permission check).
DO $$
BEGIN
  IF to_regclass('storage.buckets') IS NOT NULL THEN
    INSERT INTO storage.buckets (id, name, public) VALUES ('session-audio', 'session-audio', false)
    ON CONFLICT (id) DO NOTHING;
  END IF;
END $$;
