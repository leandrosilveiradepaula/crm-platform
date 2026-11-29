-- Virtual assistant AI provider connection, one row per organization. The
-- API key is stored only encrypted by the application (AES-256-GCM with a
-- server-side key, never sent back to the browser). Server-only table: RLS
-- on, no grants to anon/authenticated, access through service_role.

CREATE TABLE IF NOT EXISTS public.service_agent_llm (
  organization_id uuid PRIMARY KEY,
  provider text NOT NULL DEFAULT 'anthropic',
  model text NOT NULL,
  effort text NOT NULL DEFAULT 'medium',
  api_key_ciphertext text,
  api_key_hint text,
  last_test_at timestamptz,
  last_test_ok boolean,
  last_test_message text,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT service_agent_llm_provider_check CHECK (provider = ANY (ARRAY['anthropic'::text])),
  CONSTRAINT service_agent_llm_effort_check CHECK (effort = ANY (ARRAY['low'::text, 'medium'::text, 'high'::text])),
  CONSTRAINT service_agent_llm_model_check CHECK (char_length(model) BETWEEN 1 AND 80),
  CONSTRAINT service_agent_llm_hint_check CHECK (api_key_hint IS NULL OR char_length(api_key_hint) <= 8),
  CONSTRAINT service_agent_llm_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.profiles(id) ON DELETE SET NULL
);

ALTER TABLE public.service_agent_llm ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.service_agent_llm FROM anon;
REVOKE ALL ON TABLE public.service_agent_llm FROM authenticated;
GRANT ALL ON TABLE public.service_agent_llm TO service_role;

COMMENT ON TABLE public.service_agent_llm IS
  'Conexão do assistente virtual com o provedor de IA; a chave fica só cifrada pela aplicação.';
