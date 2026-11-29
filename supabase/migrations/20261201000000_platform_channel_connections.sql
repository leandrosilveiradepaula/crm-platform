-- Channel connections (WhatsApp) per organization, the external reference
-- that deduplicates leads created by an integration, and what the service
-- inbox needs to answer on WhatsApp.
--
-- channel_connections holds what the provider needs to reach the organization:
-- the provider's account id (WhatsApp phone number id), the webhook verify
-- token and the provider secrets. Secrets are stored only encrypted by the
-- application (AES-256-GCM, CRM_SECRETS_KEY) and never returned to the
-- browser. Server-only table: RLS on, no grants to anon/authenticated.
--
-- leads.external_ref identifies a lead at its source (e.g. the WhatsApp
-- number that opened it), so a webhook delivered twice creates one lead.

CREATE TABLE IF NOT EXISTS public.channel_connections (
  organization_id uuid NOT NULL,
  channel text NOT NULL,
  external_id text,
  display_name text,
  verify_token_hash text,
  verify_token_ciphertext text,
  app_secret_ciphertext text,
  access_token_ciphertext text,
  access_token_hint text,
  enabled boolean NOT NULL DEFAULT true,
  last_event_at timestamptz,
  last_test_at timestamptz,
  last_test_ok boolean,
  last_test_message text,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT channel_connections_pkey PRIMARY KEY (organization_id, channel),
  CONSTRAINT channel_connections_channel_check CHECK (channel = ANY (ARRAY['whatsapp'::text])),
  CONSTRAINT channel_connections_external_id_check CHECK (external_id IS NULL OR char_length(external_id) BETWEEN 1 AND 64),
  CONSTRAINT channel_connections_hint_check CHECK (access_token_hint IS NULL OR char_length(access_token_hint) <= 8),
  CONSTRAINT channel_connections_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.profiles(id) ON DELETE SET NULL
);

-- One organization per provider account and per verify token.
CREATE UNIQUE INDEX IF NOT EXISTS uq_channel_connections_external
  ON public.channel_connections USING btree (channel, external_id) WHERE external_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS uq_channel_connections_verify_token
  ON public.channel_connections USING btree (verify_token_hash) WHERE verify_token_hash IS NOT NULL;

ALTER TABLE public.channel_connections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.channel_connections FROM anon;
REVOKE ALL ON TABLE public.channel_connections FROM authenticated;
GRANT ALL ON TABLE public.channel_connections TO service_role;

ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS external_ref text;
CREATE UNIQUE INDEX IF NOT EXISTS uq_leads_org_external_ref
  ON public.leads USING btree (organization_id, external_ref) WHERE external_ref IS NOT NULL;

-- Conversations: when the contact last wrote (WhatsApp's 24-hour window) and
-- whether the conversation came from the built-in simulator (never sent out).
ALTER TABLE public.omnichannel_conversations
  ADD COLUMN IF NOT EXISTS last_inbound_at timestamptz,
  ADD COLUMN IF NOT EXISTS is_simulated boolean NOT NULL DEFAULT false;

COMMENT ON TABLE public.channel_connections IS
  'Conexões de canais (WhatsApp) por organização; segredos só cifrados pela aplicação.';
COMMENT ON COLUMN public.leads.external_ref IS
  'Identificador do lead na origem (ex.: whatsapp:<número>), para não duplicar entregas de integrações.';
COMMENT ON COLUMN public.omnichannel_conversations.last_inbound_at IS
  'Última mensagem do contato; define a janela de 24 horas do WhatsApp.';
COMMENT ON COLUMN public.omnichannel_conversations.is_simulated IS
  'Conversa criada pelo simulador de WhatsApp: nada é enviado para fora.';
