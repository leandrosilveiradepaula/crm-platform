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

## 28/11/2026 — vocabulário configurável por organização (Claude Code)

Bloco pós-importação, branch `claude/project-thread-40sws4` a partir da main com PR #1 mesclada. Termos de revenda de TI (hardware/software/licenças/distribuidor/fabricante/part number/IBM/Lenovo) passam por `src/config/vocabulary.ts`: modelos `generic` (padrão) e `it_reseller` (termos da origem), sobrescritas por organização em `app_settings` chave `vocabulary`, editadas em Configurações → Vocabulário (ação auditada `vocabulary.save`, permissão `settings:manage_organization`). Só rótulos mudam; valores armazenados (`Distribuidor`, `Fabricante`, `distribuidor_pagou`, chaves hardware/software, tipos de ativo) e regras de classificação/comissão ficam iguais. Detalhes, telas e pendências: `docs/handoff/VOCABULARY.md`.

Achados herdados não corrigidos: estoque simulado aleatório na busca de produtos (`distributorConnect.ts`), validade fixa "25 de março de 2025" no estudo de preços web, exemplos de TI em prompts de IA de proposta/especificação, proposta pública sem marca da organização.

Testes de server actions carregam módulos sem alias `@/`: módulos importados por `settings/actions.ts`, `SettingsService` e `productClassification` usam import relativo para `config/vocabulary`.

## 28/11/2026 — conferência das tabelas reconstruídas (Claude Code)

Ferramenta `scripts/schema-compare/`: `partes/*.sql` (somente leitura, catálogo, hash de corpos), `snapshot.sh` (só banco local), `load-dump.sh` (dump só de estrutura num Supabase local vazio), `compare.mjs` (relatório). Validada por ida e volta no destino (0 diferenças fora das políticas de storage, ausentes de `supabase db dump`). Destino migrado: 63 tabelas em `public`, `crm_internal` e `service_desk`, 740 colunas, 92 políticas. Pedida ao proprietário a exportação de estrutura do Supabase da origem (opção A: SQL Editor). A consulta única deu timeout de conexão no SQL Editor (29/11); substituída por 4 consultas leves em `scripts/schema-compare/partes/` (sem `information_schema`, grants via `aclexplode`), com resultado idêntico no destino. Comparação real e correções pendentes dessa exportação; arquivos da origem ficam em `.schema-compare/`, fora do Git.

## 29/11/2026 — banco real da origem conferido (Claude Code)

Proprietário exportou as partes 1 a 5 (consulta única dava timeout no SQL Editor). 455 diferenças antes, 276 depois, todas deliberadas (`docs/handoff/SCHEMA_COMPARISON.md`). Migrations `20261029000000_platform_align_with_origin_schema.sql` (78 colunas, tipos, defaults, NOT NULL, checks, FKs, índices da origem; UNIQUE globais viraram por organização) e `20261029000100_platform_restore_origin_routines.sql` (7 rotinas que só existiam no banco: saúde do negócio, gamificação, perfil no cadastro em `auth.users`, papéis, auditoria de perfis, `updated_at`; bucket `documents`). Achados: 4 tabelas usadas pelo código não existem na origem (listas de preço, modelos de e-mail); a migration de storage de notas fiscais nunca foi aplicada na origem; RPC da sala do negócio tinha e-mail fixo da Infodive (agora e-mail do responsável). Proprietário decidiu manter `deals.expected_close_date` como `date` (origem `timestamptz`). Arquivos da origem em `.schema-compare/`, fora do Git.

## 29/11/2026 — foco no primeiro cliente: clínica de psicologia (Claude Code)

Proprietário pediu foco na Winnicott (clínica de psicologia) mantendo a plataforma genérica: leads vêm de campanhas do Instagram, caem num Kanban, um agente de WhatsApp atende, agenda consultas e converte até o fechamento. Princípio: segmento é configuração da organização, nunca nome de cliente no código. Bloco 1 (branch `claude/project-thread-ezac93`, PR rascunho): funil de leads por organização (`src/config/lead-funnel.ts`, `app_settings` chave `lead_funnel`, modelos `generic` e `psychology_clinic`, chaves de status compartilhadas), Kanban na tela Leads, campo Origem, modelo de vocabulário `psychology_clinic`, `updateLeadStage` com `leads:edit`, `LeadService.updateLead` não aceita mais `organization_id` do cliente. Plano dos blocos 2 (Meta Lead Ads) e 3 (agente WhatsApp, Cloud API oficial) em `docs/verticals/PSYCHOLOGY_CLINIC.md`; dependem de contas da Meta, número de WhatsApp e chave da API do Claude. Proposta enviada à clínica (HTML do proprietário, fora do Git) fixa o escopo: marco 15/01/2027 com agente de IA + central humana no WhatsApp, jornada do paciente no Kanban (Novo contato, Em atendimento, Triagem, Avaliação agendada, Em acompanhamento, Encerrado/alta, Reativação autorizada, saída com motivo) e integração com o Clínica Total, que é a agenda e prontuário oficiais (o CRM não confirma agendamento sem retorno dele). Clínica tem duas unidades, presencial e online, convênios. Imersão 07-11/12/2026. Leads da clínica são pessoas físicas (empresa e e-mail opcionais, telefone obrigatório); motivo de saída em `leads.lost_reason`, UTM e unidade em `leads`, tarefas do lead em `activities.lead_id` (migration `20261129000000_platform_lead_journey`). Ficha do lead em gaveta lateral no padrão dos prints da Clinia. Os prints NÃO ficam no repositório nem são acessíveis ao agente sem reenvio; o proprietário reenviou 19 em 29/11 (comparação em `docs/ux/CLINIA_LEADS_COMPARISON.md`). Proprietário se assustou quando o trabalho correu à frente dele: mostrar proposta antes de mudanças grandes de interface.

Central de atendimento (`/atendimento`, 29/11): três colunas, conversas ligadas ao lead, atribuição, assistente/equipe, filas e notas internas (migration `20261129000100_platform_service_inbox`, `InboxService`). Responder ao contato depende do WhatsApp oficial (Bloco 3). Proprietário aprovou as telas do Kanban e da ficha antes deste passo.

## 01/12/2026 — nova interface, etapa 1 (Claude Code)

Proprietário achou a interface "parecida com a antiga" e aprovou a proposta visual (artifact privado `https://claude.ai/artifact/UrVqEjKRN3fBzwyGdfMxGn`) com "gostei, prossiga", sem escolher cor nem enviar logo (padrão verde; logo pela inicial). Etapa 1 na branch `claude/project-thread-xswspz`: menu de uma coluna com nomes e marca da organização, modelos `sales`/`care` por organização (`app_settings.workspace`, inferido do funil quando não escolhido), cores predefinidas (`data-brand-color`), tela `/hoje`, barra inferior no celular. Detalhes e pendências em `docs/ux/NEW_INTERFACE.md`. Próximas etapas: Conversas e Jornada no novo desenho; Agenda como tela própria. Etapa 1 integrada (PR #8). Etapa 2 (Jornada em fases com saídas à parte e cartão com próximo passo; Conversas com filtros em cima, ficha fixa e motivo da passagem do assistente) integrada (PR #9). Etapa 3 (tela `/agenda` semanal por profissional, com horários livres) integrada (PR #10). Logo da organização: envio em Configurações → Identidade (PNG/JPEG/WebP até 256 KB, SVG recusado, guardado como data URL em `app_settings.organization.logo_url` com `logo_tone` claro/escuro detectado no navegador); o menu mostra o logo, com placa branca quando escuro. O arquivo do logo do cliente não entra no repositório; o proprietário envia pela tela. Prints reais exigem Docker iniciado à mão no ambiente do agente (`setsid nohup dockerd &`, senão ele morre entre turnos), Supabase CLI via npx e `SUPABASE_INTERNAL_IMAGE_REGISTRY=docker.io`.

## 01/12/2026 — revisão do fluxo de entrada de leads da clínica (Claude Code)

Leads chegam pelo Instagram (anúncio ou perfil) que abre o WhatsApp Business, ou por cadastro manual. Correções na branch `claude/project-thread-26q7gy`: deduplicação por telefone (DDD + 8 últimos dígitos) ligando a primeira mensagem do WhatsApp ao lead já cadastrado, aviso de telefone repetido no formulário (não bloqueia), origem Instagram pela frase da bio, Novo contato → Em atendimento na primeira resposta, quem está em Não agendou/Encerrado volta para Novo contato ao escrever de novo (decisão do proprietário), regra configurável que tira da jornada quem não responde em X dias (Configurações → Funil, cron `/api/cron/lead-inactivity`), "Ver conversa" abre a central. Depois: Veio/Faltou e Remarcar na Agenda (colunas `attendance`, `rescheduled_from`; migration `20261205000000`). Pendências de decisão em `docs/verticals/PSYCHOLOGY_CLINIC.md`.

Bloco seguinte (aprovado 01/12/2026): "Enviar WhatsApp" na ficha com modelo aprovado (Configurações → Canais), "Agendar" na ficha sem conversa, `vercel.json` com cron diário da regra de sem resposta (11:00 UTC). Lembretes de hora em hora não entraram no cron (plano gratuito da Vercel só aceita diário).

## Next action

Complete the single authorized block in `docs/codex/CURRENT_TASK.md`. Update this memory with verified new repository SHA, actual outcomes and unresolved limitations.
