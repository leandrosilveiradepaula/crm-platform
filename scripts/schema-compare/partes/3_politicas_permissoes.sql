-- CRM Platform: estrutura do banco, SEM dados. Somente leitura (consulta só o catálogo).
-- Rodar no SQL Editor do Supabase e exportar o resultado (uma linha, coluna "snapshot").
-- Parte 3 de 4: políticas RLS e permissões (grants) das tabelas.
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
policies AS (
  SELECT jsonb_object_agg(n.nspname || '.' || c.relname || '.' || p.polname, jsonb_build_object(
    'command', CASE p.polcmd WHEN 'r' THEN 'SELECT' WHEN 'a' THEN 'INSERT' WHEN 'w' THEN 'UPDATE' WHEN 'd' THEN 'DELETE' ELSE 'ALL' END,
    'permissive', CASE WHEN p.polpermissive THEN 'PERMISSIVE' ELSE 'RESTRICTIVE' END,
    'roles', (SELECT to_jsonb(array_agg(CASE WHEN rid = 0 THEN 'public' ELSE pg_get_userbyid(rid)::text END ORDER BY 1))
              FROM unnest(p.polroles) AS rid),
    'using', pg_get_expr(p.polqual, p.polrelid),
    'with_check', pg_get_expr(p.polwithcheck, p.polrelid)
  )) AS v
  FROM pg_policy p
  JOIN pg_class c ON c.oid = p.polrelid
  JOIN pg_namespace n ON n.oid = c.relnamespace
  WHERE n.oid IN (SELECT oid FROM app_schemas) OR n.nspname = 'storage'
),
grants AS (
  SELECT r.nspname || '.' || r.relname || ' -> ' ||
           CASE WHEN g.grantee = 0 THEN 'PUBLIC' ELSE pg_get_userbyid(g.grantee)::text END AS k,
         g.privilege_type
  FROM rels r, aclexplode(r.relacl) g
  WHERE r.relacl IS NOT NULL
    AND g.privilege_type <> 'MAINTAIN' -- só existe no PostgreSQL 17+; origem pode ser 15
),
table_grants AS (
  SELECT jsonb_object_agg(k, privs) AS v FROM (
    SELECT k, to_jsonb(array_agg(DISTINCT privilege_type ORDER BY privilege_type)) AS privs
    FROM grants
    WHERE split_part(k, ' -> ', 2) IN ('anon', 'authenticated', 'service_role', 'PUBLIC')
    GROUP BY k
  ) s
)
SELECT jsonb_build_object(
  'format', 'crm-platform-schema-snapshot/1',
  'part', 3,
  'server_version', current_setting('server_version'),
  'policies', COALESCE((SELECT v FROM policies), '{}'::jsonb),
  'table_grants', COALESCE((SELECT v FROM table_grants), '{}'::jsonb)
) AS snapshot;
