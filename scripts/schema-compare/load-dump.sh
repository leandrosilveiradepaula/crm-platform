#!/usr/bin/env bash
# Carrega um dump SOMENTE DE ESTRUTURA da origem num Supabase local vazio
# (sem nenhuma migration deste repositório) e gera a fotografia dele.
#
#   scripts/schema-compare/load-dump.sh <schema.sql> <pasta-saida>
#
# Requer Docker e Supabase CLI v2. Sobe uma pilha própria em portas 55xxx,
# separada da pilha do repositório, e a derruba no fim (sem backup).
# Recusa o arquivo se ele contiver dados (COPY ... FROM stdin / INSERT INTO).
set -euo pipefail

dump="${1:?uso: load-dump.sh <schema.sql> <pasta-saida>}"
out="${2:?uso: load-dump.sh <schema.sql> <pasta-saida>}"
here="$(cd "$(dirname "$0")" && pwd)"
supabase_bin="${SUPABASE_BIN:-supabase}"

if grep -Eq '^(COPY [^ ]+ .*FROM stdin|INSERT INTO )' "$dump"; then
  echo "load-dump.sh: o arquivo parece conter dados. Use um dump somente de estrutura." >&2
  exit 2
fi

stack="$(mktemp -d)"
trap '(cd "$stack" && "$supabase_bin" stop --no-backup >/dev/null 2>&1) || true; rm -rf "$stack"' EXIT
mkdir -p "$stack/supabase/migrations"
cat > "$stack/supabase/config.toml" <<'TOML'
project_id = "crm-platform-origin-dump"
[api]
port = 55321
[db]
port = 55322
shadow_port = 55320
major_version = 17
[db.seed]
enabled = false
[studio]
enabled = false
[inbucket]
enabled = false
[analytics]
enabled = false
TOML

(cd "$stack" && "$supabase_bin" start -x studio,imgproxy,edge-runtime,logflare,vector,realtime,supavisor,mailpit >/dev/null)
url="postgresql://postgres:postgres@127.0.0.1:55322/postgres"

# Num Supabase novo, o papel postgres concede tudo a anon/authenticated/
# service_role por privilégio padrão em public. O dump traz os GRANTs reais,
# mas não revoga esses implícitos; sem isto os grants comparados ficariam
# falsos. Revogar antes de carregar reproduz exatamente o ACL do dump.
psql "$url" -X -q -v ON_ERROR_STOP=1 <<'SQL'
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON TABLES FROM anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON SEQUENCES FROM anon, authenticated, service_role;
ALTER DEFAULT PRIVILEGES FOR ROLE postgres IN SCHEMA public REVOKE ALL ON FUNCTIONS FROM anon, authenticated, service_role;
SQL

# Erros do tipo "já existe" são esperados (objetos do próprio Supabase).
# Qualquer outro erro é listado para revisão.
psql "$url" -X -q -v ON_ERROR_STOP=0 -f "$dump" 2> "$out.load-errors.log" >/dev/null || true
unexpected="$(grep -E 'ERROR' "$out.load-errors.log" | grep -vE 'already exists|must be owner|permission denied to change default privileges' || true)"
if [[ -n "$unexpected" ]]; then
  echo "load-dump.sh: erros ao carregar o dump (ver $out.load-errors.log):" >&2
  echo "$unexpected" | head -20 >&2
fi

"$here/snapshot.sh" "$url" "$out"
