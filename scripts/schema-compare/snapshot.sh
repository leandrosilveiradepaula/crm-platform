#!/usr/bin/env bash
# Gera a fotografia de estrutura (catalog_snapshot.sql) de um banco DESCARTÁVEL.
#
#   scripts/schema-compare/snapshot.sh <postgres-url> <saida.json>
#
# Uso previsto: o banco local do `supabase start` deste repositório
# (postgresql://postgres:postgres@127.0.0.1:54322/postgres) ou um banco local
# onde foi carregado o dump somente de estrutura da origem (load-dump.sh).
# Nunca aponte para o banco hospedado da origem: lá o proprietário roda
# catalog_snapshot.sql no SQL Editor, somente leitura.
set -euo pipefail

url="${1:?uso: snapshot.sh <postgres-url> <saida.json>}"
out="${2:?uso: snapshot.sh <postgres-url> <saida.json>}"
here="$(cd "$(dirname "$0")" && pwd)"

case "$url" in
  *127.0.0.1*|*localhost*) ;;
  *) echo "snapshot.sh: só bancos locais descartáveis (127.0.0.1/localhost)." >&2; exit 2 ;;
esac

psql "$url" -X -q -t -A -v ON_ERROR_STOP=1 -f "$here/catalog_snapshot.sql" > "$out"
node -e 'const s=JSON.parse(require("fs").readFileSync(process.argv[1],"utf8"));if(s.format!=="crm-platform-schema-snapshot/1")process.exit(1);console.error(`snapshot: ${Object.keys(s.tables).length} tabelas, ${Object.keys(s.columns).length} colunas, ${Object.keys(s.policies).length} políticas`)' "$out"
