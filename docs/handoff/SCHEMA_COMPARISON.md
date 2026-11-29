# Estrutura reconstruída × banco real da origem

Conferência pedida no pós-importação: as tabelas e colunas que o banco hospedado do CRM Infodive ganhou fora das migrations tinham sido **reconstruídas** (ver `DATABASE_BASELINE.md`). Em 29/11/2026 o proprietário exportou a estrutura real da origem com as consultas de `scripts/schema-compare/partes/` (somente catálogo, sem dados). Os arquivos exportados ficam fora do Git (`.schema-compare/`).

## Resultado

| | Antes | Depois |
|---|---|---|
| Diferenças totais (`compare.mjs`) | 455 | 276, todas deliberadas (abaixo) |
| Colunas que só existiam na origem | 78 | 0 |
| Funções que só existiam na origem | 7 | 0 |
| Triggers que só existiam na origem | 8 (inclui `auth.users`) | 0 |
| Constraints/índices só da origem | 31 / 25 | 4 / 4 (UNIQUE globais, trocados por UNIQUE por organização) |

As 19 tabelas reconstruídas: 15 existem na origem e foram alinhadas; 4 (`email_templates`, `price_lists`, `price_list_templates`, `product_price_history`) **não existem no banco real**. O código as usa (modelos de e-mail, importação de listas de preço), então essas funções nunca funcionaram em produção. Ficam no destino.

Código das funções: o catálogo da origem guarda o código com quebras de linha CRLF, então o hash MD5 da parte 4 sempre difere. A conferência foi feita pelo código-fonte (parte 5) sem `\r` e sem espaços no fim das linhas. Ficaram idênticas `calculate_deal_health`, `handle_new_user`, `is_manager`, `is_admin_or_manager`, `update_updated_at_column`, `get_proposal_by_public_token`, `get_next_proposal_number` e `sign_proposal`. `normalize_casing` difere só por 2 linhas em branco. As outras três diferem pelas adaptações descritas abaixo.

## O que foi corrigido

Duas migrations novas, depois de todas as existentes. Nenhuma migration histórica mudou.

`20261029000000_platform_align_with_origin_schema.sql`
- Adiciona as 78 colunas da origem (ex.: `leads.ie/number/complement/owner/score`, `deals.commission_status/commission_paid_at/lead_id/next_step`, `documents.version/parent_id/quote_id`, `proposals.interaction_status/views_count`). Em `proposal_versions`, renomeia `version`→`version_number` e `content`→`data`.
- Tipos: medalhas com id em texto (`gamification_badges.id`, `user_badges.badge_id`), `user_scores` com PK `user_id`, `deals.risk_factors` em `jsonb`, `proposals.discount/subtotal/total` e `profiles.yearly_goal` em `numeric(15,2)`.
- Defaults da origem (ex.: `deals.probability` 20, `deals.stage` `'lead'`, `health_score` 100, `automations.is_active` true, `profiles.role` `'vendedor'`, metas trimestrais zeradas).
- NOT NULL que a origem exige (ex.: `leads.company/contact_name`, `products.brand/category`, `documents.*`, `sales_orders.deal_id`).
- Checks, FKs, ações `ON DELETE` e índices da origem. `webhooks.status` aceita `'error'`, que é o que a aplicação grava (`src/hooks/useWebhooks.ts`). A reconstrução usava `'failed'`.

`20261029000100_platform_restore_origin_routines.sql`
- `update_updated_at_column` e os triggers de `updated_at` em `api_keys`, `automations`, `integrations`, `proposals` e `webhooks`.
- `calculate_deal_health` + `on_deal_update_health`: pontuação, tendência e fatores de risco do negócio. Mantém o estágio `'neogtiation'`, com a grafia da origem.
- `handle_deal_won_gamification` + `on_deal_won_score`. **Adaptado:** grava `organization_id` em pontuação e medalhas. A medalha entra no catálogo na primeira concessão, porque um banco novo não tem as linhas de medalha da origem e a FK abortaria a gravação do negócio.
- `handle_new_user` + `on_auth_user_created` em `auth.users`: o perfil nasce no cadastro com e-mail. O cadastro por convite já faz upsert do perfil.
- `is_manager`, `is_admin_or_manager`.
- `log_activity` + `audit_profiles_changes`. **Adaptado:** grava `organization_id`. Perfil ainda sem organização não gera linha, em vez de abortar o cadastro.
- `get_deal_room_by_token`: a origem devolvia um e-mail fixo da Infodive como contato do responsável. Agora devolve o e-mail do perfil do responsável.
- Bucket privado `documents`, usado por `DocumentService` e existente na origem, que nenhuma migration criava.
- Permissões: rotinas `SECURITY DEFINER` sem execução por `anon`, como na origem.

Ajustes de teste/QA:
- `docs/ui/QA_SYNTHETIC_FIXTURES.sql`: os leads usavam `name` (coluna inventada); agora usam `contact_name`, que é o que a tela lê. O produto isolado ganhou marca.
- `test/e2e/local-qa/provision-local-auth.mjs`: o perfil passa a ser completado com upsert, porque o trigger de cadastro já o cria.

## Diferenças mantidas de propósito

| Diferença | Motivo |
|---|---|
| `organization_id` e política restritiva por organização em 13 tabelas que a origem não isolava (`campaigns`, `scenarios`, `user_scores`, `proposal_signatures`...) | Isolamento multiempresa. A origem tinha essas tabelas sem tenant. |
| UNIQUE global de `accounts.cnpj`, `products.sku`, `integrations.provider`, `organization_settings.key` → UNIQUE por organização | Na plataforma, duas organizações podem ter o mesmo cliente/SKU. |
| NOT NULL extras do destino (`organization_id`, `created_at`, contadores com default) | Endurecimento; sem efeito para a aplicação. |
| FKs para `profiles` em vez de `auth.users` (`deals.owner_id`, `user_scores`, `user_badges`, `project_handovers.technical_lead_id`) | A aplicação faz embed `profiles(...)` via PostgREST (ex.: líderes no Dashboard). |
| `deals.expected_close_date` como `date` (origem: `timestamptz`) | A data salva à meia-noite UTC aparece como o dia anterior no horário de Brasília. Manter `date` evita esse deslocamento. **Proprietário decidiu manter `date` (29/11/2026).** |
| `deal_products.quantity` `numeric` (origem: `integer`) e `distributor_branch_id` `uuid` com FK (origem: `text`) | Mais permissivo / com integridade; mesmos valores para a aplicação. |
| `deal_products.category` sem default `'Hardware'` | Vocabulário genérico da plataforma (`docs/handoff/VOCABULARY.md`); a aplicação sempre envia a categoria. |
| 117 colunas só do destino (ex.: `deals.updated_at`, `accounts.description`, `leads.name/source`) | Extras anuláveis da reconstrução ou do histórico; não atrapalham. Remover exigiria provar que nenhum código usa. |
| Bucket `company-logos` e suas 8 políticas não portados | A aplicação atual não usa esse bucket; as políticas da origem deixavam qualquer usuário trocar o logo de qualquer empresa. |
| Políticas de `organization_settings` (só admin insere/atualiza) não portadas | Tabela sem uso pela aplicação; acesso só pelo servidor. |
| Políticas de storage `invoices` existem só no destino | A migration histórica `20260310144500` nunca foi aplicada no banco real. |
| `crm_qa_internal.tenant_fixture` | Existe só no banco de QA (fixture), não é da aplicação. |

## Evidência

- Supabase local (CLI 2.122.1, PostgreSQL 17.11): 82/82 migrations aplicadas em banco novo, verificador `PLATFORM_BOOTSTRAP_VERIFY=PASS`, as duas fixtures de QA aplicadas sobre o schema migrado.
- Teste dos gatilhos portados em transação revertida: cadastro em `auth.users` cria o perfil com `role='vendedor'`; o negócio parado há 20 dias fica com saúde 90, `declining` e o fator "Atenção: Estagnado há +14 dias"; ganhar o negócio cria a pontuação (1 negócio, 115 pontos, com organização) e a medalha `fast_track`.
- Comparação depois das correções: 276 diferenças, todas na tabela acima.
- A prova oficial continua sendo o CI (`crm-b4-local-authenticated.yml`): matriz autenticada e jornadas sobre o banco migrado.
