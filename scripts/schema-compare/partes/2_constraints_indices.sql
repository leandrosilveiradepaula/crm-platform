-- CRM Platform: estrutura do banco, SEM dados. Somente leitura (consulta só o catálogo).
-- Rodar no SQL Editor do Supabase e exportar o resultado (uma linha, coluna "snapshot").
-- Parte 2 de 4: constraints (PK, FK, UNIQUE, CHECK) e índices.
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
constraints AS (
  SELECT jsonb_object_agg(r.nspname || '.' || r.relname || '.' || co.conname, jsonb_build_object(
    'type', co.contype::text,
    'definition', pg_get_constraintdef(co.oid, true)
  )) AS v
  FROM pg_constraint co JOIN rels r ON r.oid = co.conrelid
  WHERE co.contype IN ('p', 'u', 'f', 'c', 'x')
),
indexes AS (
  SELECT jsonb_object_agg(r.nspname || '.' || r.relname || '.' || ic.relname, jsonb_build_object(
    'definition', regexp_replace(pg_get_indexdef(i.indexrelid), '^CREATE (UNIQUE )?INDEX \S+ ', 'CREATE \1INDEX '),
    'constraint_backed', EXISTS (SELECT 1 FROM pg_constraint c2 WHERE c2.conindid = i.indexrelid)
  )) AS v
  FROM pg_index i
  JOIN rels r ON r.oid = i.indrelid
  JOIN pg_class ic ON ic.oid = i.indexrelid
)
SELECT jsonb_build_object(
  'format', 'crm-platform-schema-snapshot/1',
  'part', 2,
  'server_version', current_setting('server_version'),
  'constraints', COALESCE((SELECT v FROM constraints), '{}'::jsonb),
  'indexes', COALESCE((SELECT v FROM indexes), '{}'::jsonb)
) AS snapshot;
