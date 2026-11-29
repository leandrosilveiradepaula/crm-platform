-- CRM Platform: estrutura do banco, SEM dados. Somente leitura (consulta só o catálogo).
-- Rodar no SQL Editor do Supabase e exportar o resultado (uma linha, coluna "snapshot").
-- Parte 1 de 4: tabelas, colunas, enums, extensões.
WITH
app_schemas AS (
  SELECT oid, nspname FROM pg_namespace
  WHERE nspname NOT LIKE 'pg\_%' AND nspname NOT LIKE '\_%'
    AND nspname NOT IN ('information_schema', 'auth', 'storage', 'extensions', 'graphql',
      'graphql_public', 'realtime', 'vault', 'pgsodium', 'pgsodium_masks', 'net',
      'supabase_functions', 'supabase_migrations', 'cron', 'pgbouncer', 'pgtle')
),
rels AS (
  SELECT c.oid, n.nspname, c.relname, c.relkind, c.relrowsecurity, c.relforcerowsecurity, c.relacl
  FROM pg_class c JOIN app_schemas n ON n.oid = c.relnamespace
  WHERE c.relkind IN ('r', 'p', 'v', 'm')
    AND NOT EXISTS (SELECT 1 FROM pg_depend d
      WHERE d.classid = 'pg_class'::regclass AND d.objid = c.oid AND d.deptype = 'e')
),
tables AS (
  SELECT jsonb_object_agg(nspname || '.' || relname, jsonb_build_object(
    'kind', CASE relkind WHEN 'r' THEN 'table' WHEN 'p' THEN 'partitioned' WHEN 'v' THEN 'view' ELSE 'matview' END,
    'rls', relrowsecurity,
    'rls_forced', relforcerowsecurity
  )) AS v FROM rels
),
columns AS (
  SELECT jsonb_object_agg(r.nspname || '.' || r.relname || '.' || a.attname, jsonb_build_object(
    'type', format_type(a.atttypid, a.atttypmod),
    'not_null', a.attnotnull,
    'default', pg_get_expr(ad.adbin, ad.adrelid),
    'identity', NULLIF(a.attidentity::text, ''),
    'generated', NULLIF(a.attgenerated::text, '')
  )) AS v
  FROM rels r
  JOIN pg_attribute a ON a.attrelid = r.oid AND a.attnum > 0 AND NOT a.attisdropped
  LEFT JOIN pg_attrdef ad ON ad.adrelid = a.attrelid AND ad.adnum = a.attnum
  WHERE r.relkind IN ('r', 'p')
),
enums AS (
  SELECT jsonb_object_agg(n.nspname || '.' || t.typname, (
    SELECT to_jsonb(array_agg(e.enumlabel ORDER BY e.enumsortorder)) FROM pg_enum e WHERE e.enumtypid = t.oid
  )) AS v
  FROM pg_type t JOIN app_schemas n ON n.oid = t.typnamespace
  WHERE t.typtype = 'e'
),
extensions AS (
  SELECT jsonb_object_agg(e.extname, n.nspname) AS v
  FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace
)
SELECT jsonb_build_object(
  'format', 'crm-platform-schema-snapshot/1',
  'part', 1,
  'server_version', current_setting('server_version'),
  'tables', COALESCE((SELECT v FROM tables), '{}'::jsonb),
  'columns', COALESCE((SELECT v FROM columns), '{}'::jsonb),
  'enums', COALESCE((SELECT v FROM enums), '{}'::jsonb),
  'extensions', COALESCE((SELECT v FROM extensions), '{}'::jsonb)
) AS snapshot;
