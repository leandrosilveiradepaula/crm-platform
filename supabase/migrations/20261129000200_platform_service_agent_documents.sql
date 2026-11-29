-- Virtual assistant reference documents (Settings > Assistente). The server
-- extracts the text of an uploaded file (or takes pasted text) and keeps only
-- the text; the original file is not stored. Server-only table: RLS on, no
-- grants to anon/authenticated, application access through service_role with
-- an explicit organization filter.

CREATE TABLE IF NOT EXISTS public.service_agent_documents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  title text NOT NULL,
  source text NOT NULL DEFAULT 'file',
  file_name text,
  mime_type text,
  file_size integer,
  content text NOT NULL,
  char_count integer NOT NULL DEFAULT 0,
  enabled boolean NOT NULL DEFAULT true,
  created_by uuid,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT service_agent_documents_source_check CHECK (source = ANY (ARRAY['file'::text, 'text'::text])),
  CONSTRAINT service_agent_documents_title_check CHECK (char_length(title) BETWEEN 1 AND 120),
  CONSTRAINT service_agent_documents_content_check CHECK (char_length(content) BETWEEN 1 AND 200000),
  CONSTRAINT service_agent_documents_size_check CHECK (file_size IS NULL OR file_size BETWEEN 1 AND 5242880),
  CONSTRAINT service_agent_documents_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.profiles(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_service_agent_documents_org
  ON public.service_agent_documents USING btree (organization_id, created_at DESC);

ALTER TABLE public.service_agent_documents ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.service_agent_documents FROM anon;
REVOKE ALL ON TABLE public.service_agent_documents FROM authenticated;
GRANT ALL ON TABLE public.service_agent_documents TO service_role;

COMMENT ON TABLE public.service_agent_documents IS
  'Documentos de referência do assistente virtual: só o texto extraído, por organização.';
