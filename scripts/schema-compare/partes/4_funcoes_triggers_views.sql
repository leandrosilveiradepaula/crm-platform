-- CRM Platform: estrutura do banco, SEM dados. Somente leitura (consulta só o catálogo).
-- Rodar no SQL Editor do Supabase e exportar o resultado (uma linha, coluna "snapshot").
-- Parte 4 de 4: funções/RPC, triggers e views.
-- O código das funções e views sai só como hash MD5, nunca como texto.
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
funcs AS (
  SELECT p.oid, n.nspname, p.proname, pg_get_function_identity_arguments(p.oid) AS args,
         p.prolang, p.prosecdef, p.provolatile, p.proconfig, p.prosrc
  FROM pg_proc p JOIN app_schemas n ON n.oid = p.pronamespace
  WHERE p.prokind IN ('f', 'p')
    AND NOT EXISTS (SELECT 1 FROM pg_depend d
      WHERE d.classid = 'pg_proc'::regclass AND d.objid = p.oid AND d.deptype = 'e')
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
)
SELECT jsonb_build_object(
  'format', 'crm-platform-schema-snapshot/1',
  'part', 4,
  'server_version', current_setting('server_version'),
  'functions', COALESCE((SELECT v FROM functions), '{}'::jsonb),
  'triggers', COALESCE((SELECT v FROM triggers), '{}'::jsonb),
  'views', COALESCE((SELECT v FROM views), '{}'::jsonb)
) AS snapshot;
