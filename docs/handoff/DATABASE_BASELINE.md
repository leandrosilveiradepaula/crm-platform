# Banco de dados: baseline reproduzível

## Problema encontrado

O histórico de migrations da origem **não reconstrói** o banco que a aplicação usa. Replay das 75 migrations em PostgreSQL 16 vazio (com o mínimo do Supabase: papéis, `auth`, `storage`, publicação realtime): 64 passaram, 11 falharam. Causas:

1. Colisão de versão `20240129000060` (`add_show_sku_on_proposal` e `fix_deal_products_schema`).
2. Tabelas criadas direto no banco hospedado, fora das migrations: `leads`, `documents`, `proposal_versions`, `automations`, `automation_logs`, `email_templates`, `campaigns`, `deal_quotes`, `price_lists`, `price_list_templates`, `product_price_history`, `project_handovers`, `purchase_orders`, `user_scores`, `user_badges`, `gamification_badges`, `organization_settings`, `omnichannel_conversations`, `omnichannel_messages`.
3. Colunas adicionadas manualmente, inclusive `profiles.organization_id` (base de todo o isolamento multiempresa; o script da origem que fazia isso pedia para colar SQL no painel).
4. Por consequência, a migration de RLS multiempresa definitiva (`20261026204500_crm_authoritative_tenant_rls.sql`) e as duas do Service Desk abortavam num banco novo.

O QA autenticado certificado na origem rodou sobre um schema sintético (`docs/ui/QA_SUPABASE_*.sql`), não sobre as migrations. Por isso o problema não aparecia.

## Solução no destino

- As 75 migrations históricas continuam **byte a byte iguais** à origem (`supabase/HISTORICAL_MIGRATIONS.sha256`, verificado por `test/platform-database-baseline.test.ts`). Mudanças: `fix_deal_products_schema` passou a `20240129000061`, preservando a ordem lexical; e `20260310144500_secure_invoice_storage.sql` teve o `ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY` envolvido em um bloco condicional. Nas imagens atuais do Supabase, `storage.objects` pertence a `supabase_storage_admin` e já vem com RLS ativa, e o comando incondicional falha com `must be owner of table objects` (SQLSTATE 42501). O estado final é o mesmo (RLS ativa, bucket privado e as três políticas). O manifesto guarda o hash original e o teste confere o hash adaptado.
- Quatro migrations de reconstrução, todas idempotentes (`IF NOT EXISTS`), sem dados, sem políticas novas, sem grant para `anon`, aplicadas antes da RLS definitiva:
  - `20260303235900_platform_untracked_baseline_tables.sql`: `profiles.organization_id` e tabelas que migrations de março já esperavam.
  - `20261026204000_platform_untracked_email_templates.sql`: criada depois dos laços de política legados (que usavam `user_metadata`, rejeitado pela RLS definitiva).
  - `20261026204100_platform_schema_reconciliation.sql`: colunas que a aplicação usa, derivadas do schema de QA da origem, das migrations finais e de uma varredura das server actions (`select`, `insert`, `update`, filtros).
  - `20261026204200_platform_untracked_module_tables.sql`: tabelas de módulos (tabelas de preço, handover, compras, gamificação) reconstruídas a partir do código que as lê e escreve; três tabelas só referenciadas pela RLS definitiva ficam mínimas e restritas ao servidor.
- `supabase/config.toml` local (sem projeto vinculado, seed desligado).
- `scripts/verify_platform_bootstrap.sql`: falha se faltar tabela, se `profiles.organization_id` não for UUID, se houver tabela sem RLS, grant para `anon`, função `SECURITY DEFINER` sem `search_path` ou executável por `anon`.

## Evidência local (ambiente do agente, não Supabase real)

- `20261028000000_platform_remove_legacy_seed_rows.sql` (última): a `20260220120000` semeia uma configuração "Minha Empresa" e cinco etapas de pipeline, e a `20260224000000` as atribui ao tenant de fallback legado da origem. Num banco novo esse tenant não existe, então as linhas não pertencem a ninguém e levariam o id do tenant da origem para toda instalação. A migration remove só essas linhas e só se nenhum perfil pertencer ao tenant. O verificador agora também exige banco vazio antes das fixtures (`PLATFORM_BOOTSTRAP_NOT_EMPTY`).

PostgreSQL 16.15 descartável com stub do Supabase: 80/80 migrations aplicadas, 48 tabelas, 88 políticas, verificador PASS, fixtures sintéticas aplicadas sobre o schema migrado. No CI com Supabase real (CLI v2, PostgreSQL 17), 79/79 aplicadas e verificador PASS em `8f287a1`, depois da adaptação da migration de storage. **A prova oficial é o CI** (`crm-b4-local-authenticated.yml`): `supabase start` aplica as migrations num Supabase local real, o verificador roda antes de qualquer fixture, o número de migrations aplicadas tem de bater com os arquivos, e só então o QA autenticado roda sobre esse banco.

## Riscos e limites

- É uma **reconstrução**, não um dump. Tipos, defaults, índices e constraints das tabelas reconstruídas podem divergir do banco hospedado da origem. A ferramenta `scripts/schema-compare/` (ver o README dela) compara a estrutura real da origem, exportada pelo proprietário sem dados, com o banco migrado do destino. Em 29/11/2026 a comparação rodou com a exportação real da origem; as correções e as diferenças mantidas de propósito estão em `SCHEMA_COMPARISON.md` (migrations `20261029000000` e `20261029000100`).
- Tabelas reconstruídas sem política de tenant (por exemplo `email_templates`, módulos novos) ficam acessíveis só por `service_role`, que é o caminho usado pelas server actions. Políticas por organização para elas são trabalho futuro deliberado.
- Migrations históricas incluem correções de dados da origem (e-mail do proprietário, fallback de e-mail da empresa). Num banco novo elas não fazem nada; foram mantidas por fidelidade e hash.

## Instalação em Supabase hospedado

Validado em 30/11/2026 num projeto novo (sa-east-1, Supabase CLI 3.4.0), com as opções de criação "Enable Data API" e "Grant API access to new tables automatically" marcadas e "Enable RLS on new tables automatically" desmarcada (o mesmo comportamento do Supabase local usado no CI).

1. `npx supabase login` e `npx supabase link --project-ref <ref>`.
2. **Antes do primeiro push**, no SQL Editor do projeto: `alter database postgres set search_path to "$user", public, extensions;`. No Supabase hospedado o `pgcrypto` fica no schema `extensions`, e o papel temporário que a CLI usa no push não o tem no `search_path`. Sem isso, `20240129000030_client_portal_and_proposals.sql` falha com `function gen_random_bytes(integer) does not exist`. Os papéis do Supabase (`postgres`, `authenticated`, `anon`, `service_role`) têm `search_path` próprio, que prevalece sobre o padrão do banco. As migrations históricas não foram alteradas porque o hash delas é verificado.
3. `npx supabase db push --remote` (na CLI 3.x, sem `--remote` o alvo é o banco local).
4. Rodar `scripts/verify_platform_bootstrap.sql` no SQL Editor. O resultado esperado é "Success. No rows returned"; o editor não mostra o `NOTICE` de PASS.
