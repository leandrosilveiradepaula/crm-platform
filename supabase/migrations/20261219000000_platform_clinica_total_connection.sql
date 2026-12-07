-- Connection to the Clínica Total (the clinic's current agenda), one row per
-- organization. The API key is stored only encrypted by the application
-- (AES-256-GCM with a server-side key, never sent back to the browser).
-- Server-only table: RLS on, no grants to anon/authenticated, access through
-- service_role. The CRM only reads the Clínica Total for now.

CREATE TABLE IF NOT EXISTS public.clinica_total_connection (
  organization_id uuid PRIMARY KEY,
  api_key_ciphertext text,
  api_key_hint text,
  last_test_at timestamptz,
  last_test_ok boolean,
  last_test_message text,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT clinica_total_connection_hint_check CHECK (api_key_hint IS NULL OR char_length(api_key_hint) <= 8),
  CONSTRAINT clinica_total_connection_message_check CHECK (last_test_message IS NULL OR char_length(last_test_message) <= 300),
  CONSTRAINT clinica_total_connection_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.profiles(id) ON DELETE SET NULL
);

ALTER TABLE public.clinica_total_connection ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.clinica_total_connection FROM anon;
REVOKE ALL ON TABLE public.clinica_total_connection FROM authenticated;
GRANT ALL ON TABLE public.clinica_total_connection TO service_role;

COMMENT ON TABLE public.clinica_total_connection IS
  'Conexão do CRM com o Clínica Total (só leitura por enquanto); a chave fica só cifrada pela aplicação.';
