-- Agente IA: the organization may choose OpenAI (ChatGPT) besides Anthropic
-- (Claude). Only the allowed provider list changes; the key stays sealed by
-- the server and the table stays server-only.
ALTER TABLE public.service_agent_llm DROP CONSTRAINT IF EXISTS service_agent_llm_provider_check;
ALTER TABLE public.service_agent_llm
    ADD CONSTRAINT service_agent_llm_provider_check CHECK (provider = ANY (ARRAY['anthropic'::text, 'openai'::text]));
