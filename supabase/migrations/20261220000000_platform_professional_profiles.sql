-- Complete record of each professional of the agenda (personal data of the
-- clinic's team: e-mail, phone, CPF, address, health plans…), kept by the
-- CRM so its base can replace the Clínica Total's. `record` is what the team
-- edits; `clinica_total` is the last copy read from there. Server-only table:
-- RLS on, no grants to anon/authenticated, access through service_role.

CREATE TABLE IF NOT EXISTS public.professional_profiles (
  organization_id uuid NOT NULL,
  professional_id text NOT NULL,
  record jsonb NOT NULL DEFAULT '{}'::jsonb,
  clinica_total jsonb,
  clinica_total_read_at timestamptz,
  updated_by uuid,
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT professional_profiles_pkey PRIMARY KEY (organization_id, professional_id),
  CONSTRAINT professional_profiles_id_check CHECK (professional_id ~ '^[A-Za-z0-9_-]{1,40}$'),
  CONSTRAINT professional_profiles_record_check CHECK (jsonb_typeof(record) = 'object' AND octet_length(record::text) <= 20000),
  CONSTRAINT professional_profiles_copy_check CHECK (clinica_total IS NULL OR (jsonb_typeof(clinica_total) = 'object' AND octet_length(clinica_total::text) <= 20000)),
  CONSTRAINT professional_profiles_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES public.profiles(id) ON DELETE SET NULL
);

ALTER TABLE public.professional_profiles ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.professional_profiles FROM anon;
REVOKE ALL ON TABLE public.professional_profiles FROM authenticated;
GRANT ALL ON TABLE public.professional_profiles TO service_role;

COMMENT ON TABLE public.professional_profiles IS
  'Cadastro completo dos profissionais (dados pessoais da equipe); só o servidor acessa.';
