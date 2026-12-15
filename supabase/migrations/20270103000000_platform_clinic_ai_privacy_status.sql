-- Allows the clinical notes UI to distinguish an intentionally blocked
-- external transcription from a provider/network failure.
ALTER TABLE public.session_notes
    DROP CONSTRAINT session_notes_transcription_check,
    ADD CONSTRAINT session_notes_transcription_check CHECK (
        transcription_status IS NULL OR transcription_status IN ('done', 'failed', 'unavailable', 'simulated', 'privacy_blocked')
    );

COMMENT ON COLUMN public.session_notes.transcription_status IS
    'Transcription outcome. privacy_blocked means clinic audio was intentionally not sent to an external AI provider.';
