#!/usr/bin/env bash
# Gera a fotografia de estrutura (as 4 consultas de partes/) de um banco DESCARTÁVEL.
#
#   scripts/schema-compare/snapshot.sh <postgres-url> <pasta-saida>
#
# Uso previsto: o banco local do `supabase start` deste repositório
# (postgresql://postgres:postgres@127.0.0.1:54322/postgres) ou um banco local
# onde foi carregado o dump somente de estrutura da origem (load-dump.sh).
# Nunca aponte para o banco hospedado da origem: lá o proprietário roda
# as mesmas consultas de partes/ no SQL Editor, somente leitura.
# A saída é uma pasta com um JSON por parte, como a exportação da origem.
set -euo pipefail

url="${1:?uso: snapshot.sh <postgres-url> <pasta-saida>}"
out="${2:?uso: snapshot.sh <postgres-url> <pasta-saida>}"
here="$(cd "$(dirname "$0")" && pwd)"

case "$url" in
  *127.0.0.1*|*localhost*) ;;
  *) echo "snapshot.sh: só bancos locais descartáveis (127.0.0.1/localhost)." >&2; exit 2 ;;
esac

mkdir -p "$out"
for part in "$here"/partes/*.sql; do
  psql "$url" -X -q -t -A -v ON_ERROR_STOP=1 -f "$part" > "$out/$(basename "$part" .sql).json"
done
SC_COMPARE="$here/compare.mjs" SC_OUT="$out" node --input-type=module -e '
const { loadSnapshot } = await import(process.env.SC_COMPARE);
const s = loadSnapshot(process.env.SC_OUT);
console.error(`snapshot: ${Object.keys(s.tables).length} tabelas, ${Object.keys(s.columns).length} colunas, ${Object.keys(s.policies).length} políticas, ${s.sections.length} seções`);
'
