-- CRM Platform: fotografia somente de ESTRUTURA do banco (sem dados).
--
-- Somente leitura: apenas SELECT em catálogos do PostgreSQL. Não lê nenhuma
-- linha das tabelas da aplicação, não cria nem altera nada.
-- Corpos de funções e de views saem como hash MD5 (não como texto), para não
-- expor conteúdo embutido em código SQL.
--
-- Resultado: UMA linha, UMA coluna (`snapshot`) com JSON.
-- Compare com: node scripts/schema-compare/compare.mjs <origem.json> <destino.json>

WITH
app_schemas AS (
  -- Esquemas da aplicação: tudo que não é do PostgreSQL nem gerenciado pelo Supabase.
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
    AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = c.oid AND d.deptype = 'e')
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
),
policies AS (
  SELECT jsonb_object_agg(p.schemaname || '.' || p.tablename || '.' || p.policyname, jsonb_build_object(
    'command', p.cmd,
    'permissive', p.permissive,
    'roles', to_jsonb(p.roles),
    'using', p.qual,
    'with_check', p.with_check
  )) AS v
  FROM pg_policies p
  WHERE p.schemaname IN (SELECT nspname FROM app_schemas) OR p.schemaname = 'storage'
),
table_grants AS (
  SELECT jsonb_object_agg(k, privs) AS v FROM (
    SELECT r.nspname || '.' || r.relname || ' -> ' || g.grantee AS k,
           to_jsonb(array_agg(DISTINCT g.privilege_type ORDER BY g.privilege_type)) AS privs
    FROM rels r
    JOIN information_schema.role_table_grants g
      ON g.table_schema = r.nspname AND g.table_name = r.relname
    WHERE g.grantee IN ('anon', 'authenticated', 'service_role', 'PUBLIC')
    GROUP BY 1
  ) s
),
funcs AS (
  SELECT p.oid, n.nspname, p.proname, pg_get_function_identity_arguments(p.oid) AS args,
         p.prolang, p.prosecdef, p.provolatile, p.proconfig, p.prosrc
  FROM pg_proc p JOIN app_schemas n ON n.oid = p.pronamespace
  WHERE p.prokind IN ('f', 'p')
    AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = p.oid AND d.deptype = 'e')
),
functions AS (
  SELECT jsonb_object_agg(f.nspname || '.' || f.proname || '(' || f.args || ')', jsonb_build_object(
    'returns', pg_get_function_result(f.oid),
    'language', l.lanname,
    'security_definer', f.prosecdef,
    'volatility', f.provolatile::text,
    'config', to_jsonb(f.proconfig),
    'body_md5', md5(f.prosrc),
    'execute_anon', has_function_privilege('anon', f.oid, 'EXECUTE'),
    'execute_authenticated', has_function_privilege('authenticated', f.oid, 'EXECUTE')
  )) AS v
  FROM funcs f JOIN pg_language l ON l.oid = f.prolang
),
triggers AS (
  SELECT jsonb_object_agg(r.nspname || '.' || r.relname || '.' || t.tgname, jsonb_build_object(
    'definition', regexp_replace(pg_get_triggerdef(t.oid, true), '^CREATE (CONSTRAINT )?TRIGGER \S+ ', 'CREATE \1TRIGGER '),
    'enabled', t.tgenabled::text
  )) AS v
  FROM pg_trigger t JOIN rels r ON r.oid = t.tgrelid
  WHERE NOT t.tgisinternal
),
views AS (
  SELECT jsonb_object_agg(nspname || '.' || relname, jsonb_build_object(
    'definition_md5', md5(pg_get_viewdef(oid, true))
  )) AS v FROM rels WHERE relkind IN ('v', 'm')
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
  'server_version', current_setting('server_version'),
  'tables', COALESCE((SELECT v FROM tables), '{}'::jsonb),
  'columns', COALESCE((SELECT v FROM columns), '{}'::jsonb),
  'constraints', COALESCE((SELECT v FROM constraints), '{}'::jsonb),
  'indexes', COALESCE((SELECT v FROM indexes), '{}'::jsonb),
  'policies', COALESCE((SELECT v FROM policies), '{}'::jsonb),
  'table_grants', COALESCE((SELECT v FROM table_grants), '{}'::jsonb),
  'functions', COALESCE((SELECT v FROM functions), '{}'::jsonb),
  'triggers', COALESCE((SELECT v FROM triggers), '{}'::jsonb),
  'views', COALESCE((SELECT v FROM views), '{}'::jsonb),
  'enums', COALESCE((SELECT v FROM enums), '{}'::jsonb),
  'extensions', COALESCE((SELECT v FROM extensions), '{}'::jsonb)
) AS snapshot;
