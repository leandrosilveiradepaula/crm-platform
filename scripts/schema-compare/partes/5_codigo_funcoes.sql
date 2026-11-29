-- CRM Platform: estrutura do banco, SEM dados. Somente leitura (consulta só o catálogo).
-- Rodar no SQL Editor do Supabase e exportar o resultado (uma linha, coluna "snapshot").
-- Parte 5 (complementar): código-fonte das funções que existem só no banco
-- hospedado ou que lá diferem das migrations, gatilhos em auth.users e a
-- configuração dos buckets de storage (nome, público/privado, limites).
-- Não lê linhas de tabelas da aplicação nem arquivos do storage.
WITH
wanted AS (
  SELECT unnest(ARRAY[
    'calculate_deal_health', 'handle_deal_won_gamification', 'handle_new_user',
    'is_admin_or_manager', 'is_manager', 'log_activity', 'update_updated_at_column',
    'get_deal_room_by_token', 'get_proposal_by_public_token', 'sign_proposal',
    'get_next_proposal_number', 'normalize_casing'
  ]) AS proname
),
function_sources AS (
  SELECT jsonb_object_agg(p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ')',
    pg_get_functiondef(p.oid)) AS v
  FROM pg_proc p
  JOIN pg_namespace n ON n.oid = p.pronamespace AND n.nspname = 'public'
  JOIN wanted w ON w.proname = p.proname
),
auth_triggers AS (
  SELECT jsonb_object_agg(c.relname || '.' || t.tgname, pg_get_triggerdef(t.oid, true)) AS v
  FROM pg_trigger t
  JOIN pg_class c ON c.oid = t.tgrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'auth'
  WHERE NOT t.tgisinternal
),
buckets AS (
  SELECT jsonb_object_agg(b.id, jsonb_build_object(
    'public', b.public,
    'file_size_limit', b.file_size_limit,
    'allowed_mime_types', to_jsonb(b.allowed_mime_types)
  )) AS v
  FROM storage.buckets b
)
SELECT jsonb_build_object(
  'format', 'crm-platform-function-sources/1',
  'function_sources', COALESCE((SELECT v FROM function_sources), '{}'::jsonb),
  'auth_triggers', COALESCE((SELECT v FROM auth_triggers), '{}'::jsonb),
  'storage_buckets', COALESCE((SELECT v FROM buckets), '{}'::jsonb)
) AS snapshot;
