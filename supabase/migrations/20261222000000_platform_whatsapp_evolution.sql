-- WhatsApp through Evolution API (a self-hosted, unofficial WhatsApp Web
-- gateway) while the organization waits for Meta's approval of the official
-- Cloud API. It is a second connection beside the official one:
--   channel 'whatsapp_evolution', external_id = Evolution instance name,
--   server_url = the organization's Evolution server (https),
--   access_token_ciphertext = its API key (sealed by the application),
--   verify_token_* = the secret the CRM asks Evolution to send in each webhook.
--   allowed_numbers = test mode: when filled, the CRM only receives from and
--   sends to these numbers (for tests on a personal phone).
-- The CRM uses it instead of the Cloud API while it is enabled.

ALTER TABLE public.channel_connections
  ADD COLUMN IF NOT EXISTS server_url text;

ALTER TABLE public.channel_connections
  DROP CONSTRAINT IF EXISTS channel_connections_channel_check;
ALTER TABLE public.channel_connections
  ADD CONSTRAINT channel_connections_channel_check
  CHECK (channel = ANY (ARRAY['whatsapp'::text, 'whatsapp_evolution'::text]));

ALTER TABLE public.channel_connections
  DROP CONSTRAINT IF EXISTS channel_connections_server_url_check;
ALTER TABLE public.channel_connections
  ADD CONSTRAINT channel_connections_server_url_check
  CHECK (server_url IS NULL OR (char_length(server_url) <= 200 AND server_url ~ '^https://'));

ALTER TABLE public.channel_connections
  ADD COLUMN IF NOT EXISTS allowed_numbers text[] NOT NULL DEFAULT '{}'::text[];
ALTER TABLE public.channel_connections
  DROP CONSTRAINT IF EXISTS channel_connections_allowed_numbers_check;
ALTER TABLE public.channel_connections
  ADD CONSTRAINT channel_connections_allowed_numbers_check
  CHECK (cardinality(allowed_numbers) <= 10);
