# CRM Platform — memory

## 27/11/2026 — handoff from original CRM

The owner ended changes to the original product after merging PR #225. Its main commit is `5e3bf3dfcabba6200f02e53ffef0bce919e92675`, tree `de0085db57c53d0f7a324b656c4ce8f219e76be6`, identical to tested candidate `611a0a983fc66ffd1896f74382dfa51f083b1ede`.

509 automated tests; 458 authenticated matrix checks + 33 complementary cases passed. Four profiles, two synthetic organizations, 22 static administrative routes plus complementary editor/portal/public proposal cases, desktop/tablet/mobile and both themes; 355 screenshot files. This is an isolated QA baseline, not production acceptance or certification of every integration. See `docs/handoff/SOURCE_BASELINE.md` for evidence and limits.

The owner chose Claude with Claude Code to implement the new CRM Platform as an experiment. The new private repository was confirmed created, with an initial README; the handoff documentation is its bootstrap, not the application import. Preserve the old repository. Reuse the complete functional product rather than starting from scratch.

Portability findings at source: 1,007 tracked files, 10 exclude/review paths, seven environment-linked sources, 25 identity-linked application files, 37 environment variable names, 75 migration files with 74 distinct versions. No tracked .env.example or supabase/config.toml identified. Repeat discovery independently and resolve in the destination only. No secrets or customer data are included in this handoff.

## 27/11/2026 — bloco P0 em andamento (Claude Code)

Branch `platform/initial-import`, PR rascunho. Importação limpa: 619 de 1.007 arquivos, 388 excluídos com motivo (`docs/handoff/IMPORT_INVENTORY.md`). Achados reais: chave `service_role` literal em 3 scripts da origem pública (excluídos; rotação recomendada ao proprietário, ele adiou); modelo XLSX de distribuidor com dados de terceiros (excluído); imagens da origem embutidas em base64 nos PDFs (substituídas).

Identidade centralizada em `src/config/brand.ts`, por organização via `app_settings.organization`. Valor de dados `billing_entity='infodive'` mantido como constante de compatibilidade.

Banco: histórico da origem não reconstrói o schema (tabelas e colunas criadas manualmente no banco hospedado, inclusive `profiles.organization_id`). 75 migrations mantidas byte a byte (manifesto SHA-256), colisão resolvida em `20240129000061`, 4 migrations de reconstrução antes da RLS definitiva. Replay local 79/79 e verificador PASS em PostgreSQL 16 com stub; prova oficial é o CI com Supabase local (`docs/handoff/DATABASE_BASELINE.md`). QA autenticado local passa a rodar sobre o banco migrado, não sobre o schema sintético.

Lane de QA hospedado desligada (sem ambiente próprio autorizado); valores aprovados por variáveis do repositório.

## 27/11/2026 — gates do destino verdes (Claude Code)

Correções que o Supabase real (CLI v2, PostgreSQL 17) exigiu além do replay local: `20260310144500_secure_invoice_storage.sql` adaptada (o `ALTER TABLE storage.objects` virou condicional, pois a tabela pertence a `supabase_storage_admin`; manifesto guarda o hash original, teste fixa o adaptado); nova `20261028000000_platform_remove_legacy_seed_rows.sql` remove a configuração "Minha Empresa" e as 5 etapas semeadas no tenant de fallback da origem (`b4366e33-…`), só se nenhum perfil pertencer a ele; verificador passou a exigir banco vazio antes das fixtures. O smoke herdado esperava Service Desk indisponível (schema sintético sem o módulo); agora exige o módulo real.

Resultado no CI em `5005be0`: 80/80 migrations aplicadas, verificador PASS (48 tabelas, 88 políticas), matriz autenticada 458 verificações em 4 perfis, jornadas de produto 33/33, validação (tsc, 520 testes, build, render PDF, WCAG, diff), RLS e Service Desk em Postgres 16: todos verdes. Artefato de evidência visual gerado no CI; o ambiente do agente não consegue baixá-lo, então a revisão das capturas fica com uma pessoa.

Limites: schema reconstruído não confirmado contra dump da origem; lane hospedada desligada; vocabulário de revenda de TI preservado; organizações novas não recebem linhas de etapas, e a aplicação usa as etapas padrão do código (`SettingsService` `DEFAULT_STAGES`); rotação das chaves da origem adiada pelo proprietário.

## 28/11/2026 — tipografia (pedido do proprietário: "fontes estranhas", principalmente no Dashboard)

Telas renderizadas localmente com Supabase real (CLI via Docker Hub, `SUPABASE_INTERNAL_IMAGE_REGISTRY=docker.io`) e dados sintéticos. Causa: herança da origem com peso 900, espaçamento negativo e caixa alta com espaçamento largo em ~620 pontos. Correção: tokens do DS (`--ds-type-strong/heavy-weight` 700; tracking mais contido), `tracking-[0.xem]` arbitrários trocados por `tracking-widest`, caixa alta removida fora de cabeçalhos de tabela e dos modelos de documento de proposta. Dashboard: líderes mostravam UUID (sem nome do responsável) e oportunidades recentes sem empresa (contrato de dados divergente do widget); corrigidos.

## 28/11/2026 — ambiente hospedado de staging preparado no repositório (Claude Code)

Pedido do proprietário: preparar QA online em ambiente próprio. Entregue só a parte de código; os recursos hospedados ainda **não existem** (criação, custos e segredos ficam com o proprietário). Workflow manual `crm-staging-qa.yml` (`workflow_dispatch` com número da PR, desligada até `CRM_STAGING_LANE=enabled`): exige QA local verde no SHA exato, valida identidade do projeto Supabase (`check-staging-target.mjs`, ref aprovado, lista opcional de refs proibidos, só session pooler 5432 ou conexão direta), `supabase db push`, verificador de bootstrap e fixtures sintéticas só na primeira execução, espera o Preview READY do SHA (Vercel Git, alvo `preview` ou `staging`, nunca produção), bypass temporário, provisionamento das 4 contas, smoke autenticado, revogação. `vercel.json` passou a desligar deploy automático da `main`. Segredos de repositório (funciona em GitHub Free); a lane do PR com ambiente `crm-ui-qa` continua desligada. Guia em `docs/handoff/STAGING_ENVIRONMENT.md`. Limites: banco de staging compartilhado entre execuções; jornadas com escrita e capturas só no local; sem conta pessoal de navegação no staging (decisão pendente).

## Next action

Complete the single authorized block in `docs/codex/CURRENT_TASK.md`. Update this memory with verified new repository SHA, actual outcomes and unresolved limitations.
