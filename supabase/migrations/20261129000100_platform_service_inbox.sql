-- Service inbox (central de atendimento): conversations linked to leads,
-- assignment, queues and the hand-over between the virtual assistant and the
-- team. Additive only: existing rows keep their values. Both tables stay
-- RLS-locked and server-only (service_role), as in the baseline.

-- A conversation may belong to a lead before any deal exists.
ALTER TABLE public.omnichannel_conversations ALTER COLUMN deal_id DROP NOT NULL;

ALTER TABLE public.omnichannel_conversations
  ADD COLUMN IF NOT EXISTS lead_id uuid,
  ADD COLUMN IF NOT EXISTS assigned_to uuid,
  ADD COLUMN IF NOT EXISTS queue text,
  ADD COLUMN IF NOT EXISTS handled_by text NOT NULL DEFAULT 'agent',
  ADD COLUMN IF NOT EXISTS contact_name text,
  ADD COLUMN IF NOT EXISTS contact_phone text,
  ADD COLUMN IF NOT EXISTS unread_count integer NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS external_id text,
  ADD COLUMN IF NOT EXISTS closed_at timestamptz;

ALTER TABLE public.omnichannel_messages
  ADD COLUMN IF NOT EXISTS sender_type text NOT NULL DEFAULT 'contact',
  ADD COLUMN IF NOT EXISTS external_id text;

DO $service_inbox$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'omnichannel_conversations_lead_id_fkey') THEN
    ALTER TABLE public.omnichannel_conversations
      ADD CONSTRAINT omnichannel_conversations_lead_id_fkey FOREIGN KEY (lead_id) REFERENCES public.leads(id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'omnichannel_conversations_assigned_to_fkey') THEN
    ALTER TABLE public.omnichannel_conversations
      ADD CONSTRAINT omnichannel_conversations_assigned_to_fkey FOREIGN KEY (assigned_to) REFERENCES public.profiles(id) ON DELETE SET NULL;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'omnichannel_conversations_handled_by_check') THEN
    ALTER TABLE public.omnichannel_conversations
      ADD CONSTRAINT omnichannel_conversations_handled_by_check CHECK (handled_by = ANY (ARRAY['agent'::text, 'human'::text]));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'omnichannel_messages_sender_type_check') THEN
    ALTER TABLE public.omnichannel_messages
      ADD CONSTRAINT omnichannel_messages_sender_type_check CHECK (sender_type = ANY (ARRAY['contact'::text, 'agent'::text, 'human'::text, 'note'::text, 'system'::text]));
  END IF;
  -- Instagram Direct and the site chat join the existing channels.
  ALTER TABLE public.omnichannel_conversations DROP CONSTRAINT IF EXISTS omnichannel_conversations_channel_check;
  ALTER TABLE public.omnichannel_conversations
    ADD CONSTRAINT omnichannel_conversations_channel_check CHECK (channel = ANY (ARRAY['whatsapp'::text, 'instagram'::text, 'webchat'::text, 'email'::text, 'linkedin'::text, 'phone'::text]));
END;
$service_inbox$;

CREATE INDEX IF NOT EXISTS idx_omni_conversations_org_recent
  ON public.omnichannel_conversations USING btree (organization_id, last_message_at DESC);
CREATE INDEX IF NOT EXISTS idx_omni_conversations_lead ON public.omnichannel_conversations USING btree (lead_id);
CREATE INDEX IF NOT EXISTS idx_omni_conversations_assigned ON public.omnichannel_conversations USING btree (assigned_to);
-- Provider ids deduplicate webhook deliveries per organization.
CREATE UNIQUE INDEX IF NOT EXISTS uq_omni_conversations_external
  ON public.omnichannel_conversations USING btree (organization_id, channel, external_id) WHERE external_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_omni_messages_external
  ON public.omnichannel_messages USING btree (organization_id, external_id) WHERE external_id IS NOT NULL;

COMMENT ON COLUMN public.omnichannel_conversations.lead_id IS 'Lead da conversa (central de atendimento).';
COMMENT ON COLUMN public.omnichannel_conversations.assigned_to IS 'Pessoa da equipe responsável pela conversa.';
COMMENT ON COLUMN public.omnichannel_conversations.handled_by IS 'Quem responde agora: agent (assistente virtual) ou human (equipe).';
COMMENT ON COLUMN public.omnichannel_conversations.queue IS 'Fila de atendimento (texto definido pela organização).';
COMMENT ON COLUMN public.omnichannel_messages.sender_type IS 'contact, agent (assistente virtual), human (equipe), note (nota interna) ou system.';
