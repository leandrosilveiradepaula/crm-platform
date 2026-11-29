# Comparação de estrutura com o banco da origem

As tabelas e colunas que o banco hospedado do CRM Infodive ganhou fora das
migrations foram **reconstruídas** no destino (ver
`docs/handoff/DATABASE_BASELINE.md`). Esta ferramenta confere essa
reconstrução contra a estrutura real da origem, sem ler dados e sem conectar
o agente ao banco da origem.

## 1. Estrutura da origem (feito pelo proprietário)

**Opção A, recomendada.** No painel do Supabase da origem, SQL Editor, rodar
as quatro consultas de `partes/` (uma por vez) e exportar cada resultado
(CSV ou JSON) com o nome da parte. Cada consulta só lê catálogos do PostgreSQL;
corpos de funções e views saem como hash MD5. A versão de consulta única
estourou o tempo de conexão do SQL Editor; as partes são leves e evitam
`information_schema`. É a opção mais fiel: inclui grants e políticas de
`storage.objects`. Os arquivos vão numa pasta, por exemplo
`.schema-compare/origem/`.

**Opção B.** `supabase db dump --db-url "<connection string>" -f schema.sql`
(somente estrutura por padrão) ou `pg_dump --schema-only`. Depois, localmente:

```bash
scripts/schema-compare/load-dump.sh schema.sql .schema-compare/origem
```

O script sobe um Supabase local vazio em portas 55xxx, recusa arquivos com
dados (`COPY`/`INSERT`), carrega o dump e gera a fotografia. `supabase db dump`
não inclui o schema `storage`, então políticas de storage aparecem como
"só no destino" nesta opção.

Os arquivos da origem ficam em `.schema-compare/` (ignorado pelo Git). Não
versionar dumps nem fotografias da origem.

**Parte 5 (complementar).** `partes/5_codigo_funcoes.sql` traz o código-fonte
das funções que só existem na origem ou que diferem, os gatilhos em
`auth.users` e a configuração dos buckets. Serve para revisão e porte; a
comparação a ignora. Atenção: o catálogo da origem guarda o código com CRLF,
então o `body_md5` da parte 4 difere mesmo com o código igual. Para funções,
confira pelo código-fonte da parte 5, sem `\r`.

## 2. Estrutura do destino

```bash
supabase start            # aplica supabase/migrations num Supabase local
scripts/schema-compare/snapshot.sh postgresql://postgres:postgres@127.0.0.1:54322/postgres .schema-compare/destino
```

`snapshot.sh` recusa URLs que não sejam locais.

## 3. Comparar

```bash
node scripts/schema-compare/compare.mjs .schema-compare/origem .schema-compare/destino --out .schema-compare/relatorio.md
```

O relatório começa pelas 19 tabelas reconstruídas e depois lista, por seção
(tabelas/RLS, colunas, constraints, índices, políticas, grants, funções,
triggers, views, enums, extensões), o que existe só na origem, só no destino
e o que difere. Constraints e índices com a mesma definição e nome diferente
são listados à parte, sem contar como diferença. Se faltar a exportação de alguma parte, as seções dela aparecem como "não comparado". `--strict` sai com código 1
se houver diferença.

## Validação da ferramenta

As partes geram exatamente a mesma fotografia que a consulta única original (0 diferenças no destino). O privilégio `MAINTAIN` (só PostgreSQL 17+) é ignorado para não acusar diferença falsa contra uma origem em versão anterior.

Ida e volta no destino (`pg_dump --schema-only` do banco migrado →
`load-dump.sh` → `compare.mjs` contra a fotografia direta): 0 diferenças em
tabelas, colunas, constraints, índices, grants, funções e triggers; as 3
diferenças restantes são as políticas de `storage.objects`, esperadas na
opção B.
