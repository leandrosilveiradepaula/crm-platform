-- Team chat: named channels and direct messages.
--
-- Messages with neither channel_id nor recipient_id stay in the general
-- room of the organization, so every existing message keeps its place.
-- A channel is open to the whole team of its organization; a direct
-- message is seen only by its author and its recipient. Server-only, like
-- team_messages: RLS on, no grants to anon/authenticated.

CREATE TABLE IF NOT EXISTS public.team_channels (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  name text NOT NULL,
  description text,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  archived_at timestamptz,
  CONSTRAINT team_channels_pkey PRIMARY KEY (id),
  CONSTRAINT team_channels_name_check CHECK (char_length(name) BETWEEN 2 AND 40),
  CONSTRAINT team_channels_description_check CHECK (description IS NULL OR char_length(description) <= 140),
  CONSTRAINT team_channels_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.profiles(id) ON DELETE SET NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_team_channels_org_name
  ON public.team_channels USING btree (organization_id, lower(name)) WHERE archived_at IS NULL;

ALTER TABLE public.team_channels ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.team_channels FROM anon;
REVOKE ALL ON TABLE public.team_channels FROM authenticated;
GRANT ALL ON TABLE public.team_channels TO service_role;

ALTER TABLE public.team_messages ADD COLUMN IF NOT EXISTS channel_id uuid;
ALTER TABLE public.team_messages ADD COLUMN IF NOT EXISTS recipient_id uuid;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'team_messages_channel_id_fkey') THEN
    ALTER TABLE public.team_messages ADD CONSTRAINT team_messages_channel_id_fkey
      FOREIGN KEY (channel_id) REFERENCES public.team_channels(id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'team_messages_recipient_id_fkey') THEN
    ALTER TABLE public.team_messages ADD CONSTRAINT team_messages_recipient_id_fkey
      FOREIGN KEY (recipient_id) REFERENCES public.profiles(id) ON DELETE CASCADE;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'team_messages_one_place_check') THEN
    ALTER TABLE public.team_messages ADD CONSTRAINT team_messages_one_place_check
      CHECK (channel_id IS NULL OR recipient_id IS NULL);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_team_messages_channel
  ON public.team_messages USING btree (channel_id, created_at DESC) WHERE channel_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_team_messages_recipient
  ON public.team_messages USING btree (organization_id, recipient_id, created_at DESC) WHERE recipient_id IS NOT NULL;

COMMENT ON TABLE public.team_channels IS
  'Canais do chat interno da equipe (por organização). Não registrar informações clínicas.';
COMMENT ON COLUMN public.team_messages.recipient_id IS
  'Mensagem direta: só o autor e este membro veem. Nulo com channel_id nulo = sala geral.';
