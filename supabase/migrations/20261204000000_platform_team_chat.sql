-- Internal team chat: one room per organization for the people who serve
-- contacts, optionally pointing at a service conversation ("can someone
-- take this one?"). Server-only table: RLS on, no grants to
-- anon/authenticated, access through service_role keyed by organization.

CREATE TABLE IF NOT EXISTS public.team_messages (
  id uuid NOT NULL DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  author_id uuid,
  content text NOT NULL,
  conversation_id uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT team_messages_pkey PRIMARY KEY (id),
  CONSTRAINT team_messages_content_check CHECK (char_length(content) BETWEEN 1 AND 2000),
  CONSTRAINT team_messages_author_id_fkey FOREIGN KEY (author_id) REFERENCES public.profiles(id) ON DELETE SET NULL,
  CONSTRAINT team_messages_conversation_id_fkey FOREIGN KEY (conversation_id) REFERENCES public.omnichannel_conversations(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_team_messages_org_created
  ON public.team_messages USING btree (organization_id, created_at DESC);

ALTER TABLE public.team_messages ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.team_messages FROM anon;
REVOKE ALL ON TABLE public.team_messages FROM authenticated;
GRANT ALL ON TABLE public.team_messages TO service_role;

COMMENT ON TABLE public.team_messages IS
  'Chat interno da equipe por organização; pode apontar para uma conversa da central. Não registrar informações clínicas.';
