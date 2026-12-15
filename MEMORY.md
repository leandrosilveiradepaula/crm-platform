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

Leads chegam pelo Instagram (anúncio ou perfil) que abre o WhatsApp Business, ou por cadastro manual. Correções na branch `claude/project-thread-26q7gy`: deduplicação por telefone (DDD + 8 últimos dígitos) ligando a primeira mensagem do WhatsApp ao lead já cadastrado, aviso de telefone repetido no formulário (não bloqueia), origem Instagram pela frase da bio, Novo contato → Em atendimento na primeira resposta, quem está em Não agendou/Encerrado volta para Novo contato ao escrever de novo (decisão do proprietário), regra configurável que tira da jornada quem não responde em X dias (Configurações → Funil, cron `/api/cron/lead-inactivity`), "Ver conversa" abre a central. Depois: Veio/Faltou e Remarcar na Agenda (colunas `attendance`, `rescheduled_from`; migration `20261205000000`). Respostas prontas na central vêm de Configurações → Assistente (mesma fonte do agente de IA); Interesse usa os serviços da Agenda/Assistente. Depois: retomar conversa fora das 24h com o modelo aprovado, faltas sem remarcação em Hoje, indicadores por canal e Unidade/Interesse editáveis no painel da conversa. Depois: lista de espera (migration `20261206000000`), "Quem pode voltar" em Hoje (Configurações → Funil, padrão 3 meses), histórico único na ficha e topo da ficha com menu. Depois: "Enviar lembretes" de amanhã em Hoje, motivo do cancelamento (migration `20261207000000`), agenda por profissional nos Indicadores e tarefa "Ligar para remarcar" ao faltar. Pendências de decisão em `docs/verticals/PSYCHOLOGY_CLINIC.md`.

Bloco seguinte (aprovado 01/12/2026): "Enviar WhatsApp" na ficha com modelo aprovado (Configurações → Canais), "Agendar" na ficha sem conversa, `vercel.json` com cron diário da regra de sem resposta (11:00 UTC). Lembretes de hora em hora não entraram no cron (plano gratuito da Vercel só aceita diário).

## 03/12/2026 — anotações de atendimento por áudio (Claude Code)

Pedido aprovado pelo proprietário ("Começa"): o profissional manda áudio no WhatsApp da clínica depois do atendimento; o CRM guarda o áudio (bucket privado `session-audio`), transcreve com a chave OpenAI de Agente IA → Conexão (`gpt-transcribe`, alternativa `gpt-4o-transcribe`) e salva na ficha (`session_notes`, migration `20261213000000`). Paciente pelo nome falado ou pela agenda do dia do profissional; na dúvida pergunta no WhatsApp (número, nome, 0 descarta; CORRIGIR em 6 h). Leitura: administradores, usuários marcados em Configurações → Agenda → Anotações de atendimento e o próprio profissional (telefone do usuário = WhatsApp do cadastro); cada leitura auditada. Teste pelo simulador em Configurações → Canais (WhatsApp oficial ainda não conectado). Detalhes e limites em `docs/verticals/SESSION_NOTES.md`.

## 03/12/2026 — agenda oficial, Minha agenda e horário fixo (Claude Code)

Pedido do proprietário: integrar o Clínica Total (agenda atual dos psicólogos, com os dias contados) e, em paralelo, agenda própria simples e colorida; uma chave troca a fonte. `scheduling.provider` ganhou `crm` e `clinica_total` (este recusa até haver API; sem documentação pública, pedida pelo proprietário ao suporte). Tela `/minha-agenda` por vínculo profissional → usuário. Horário fixo semanal em `appointment_series` (vagas "só nesta data" x "livre toda semana", também para a IA). Migration `20261215000000_platform_agenda_source` (aplicar no crm-homologacao depois do merge). Pendências: integração real do Clínica Total, menu enxuto para quem só é profissional (hoje vê o menu da clínica). Detalhes em `docs/verticals/PSYCHOLOGY_CLINIC.md`.

## Next action

Complete the single authorized block in `docs/codex/CURRENT_TASK.md`. Update this memory with verified new repository SHA, actual outcomes and unresolved limitations.

## 03/12/2026 — revisão geral de defeitos e segurança (Claude Code, PR #31)

Crítico achado: `updateUserGoals` gravava qualquer campo do perfil (papel) com o cliente de serviço. Regra a manter: ação do servidor nunca repassa objeto do navegador a `.update()`/`.insert()`; usar `pickFields`/`withoutProtected` (`src/lib/pick-fields.ts`) e `requirePermission` (nova `goals:manage`, admin e gerente). Anotações de atendimento: o profissional lê as próprias só pelo vínculo profissional → usuário em `app_settings.session_notes.professionalUsers` (feito pelo admin), nunca pelo telefone do perfil. Convites gravam `vendedor` (a tela chama de `sales`). Next.js 16.4.6, cabeçalhos anti-clickjacking (exceto `/chat/*`), sessão de 12 h, funções em `gru1`, limite de respostas da IA no chat do site. Migration `20261214000000_platform_security_hardening` (aplicar no crm-homologacao depois do merge). Pendentes: proteção de senhas vazadas (só o proprietário liga), `xlsx` sem correção, revisão visual das telas internas logado, 105 chaves estrangeiras sem índice e 13 políticas lentas (desempenho).

## 07/12/2026 — leitura do Clínica Total

A coleção Postman da API chegou do suporte. A chave é de produção e **nunca** vai para o repositório: fica cifrada em Configurações → Agenda, na tabela `clinica_total_connection`, migration `20261219000000_platform_clinica_total_connection`, a aplicar depois do merge.

O CRM só lê, por GET: agenda, vagas livres, presença e profissionais. Agenda e Minha agenda mostram esses dados sem botões de ação. Para isso, cada profissional é ligado ao código dele no Clínica Total pelo campo `clinicaTotalId`.

Marcar e desmarcar pelo CRM continuam desligados até o teste com a clínica. A API não tem remarcação, gravação de presença nem webhook. Detalhes em `docs/verticals/PSYCHOLOGY_CLINIC.md`.

## 07/12/2026 — respostas prontas trazidas de outro atendimento

As "Perguntas frequentes" do assistente viraram **Respostas prontas** (Configurações → Assistente): título + texto (até 2.500 caracteres, até 80 itens) e a chave "O assistente de IA também usa esta resposta" (`assistant`, padrão ligado). A equipe vê todas no botão Respostas prontas de Conversas; o assistente e a sugestão da recepção usam só as marcadas. Sem migration (campo dentro de `app_settings.service_agent`). Os textos da clínica não ficam no repositório: são carregados por SQL fora dele.

## 08/12/2026 — avaliação geral depois das remodelações do dia

- Agenda: o nome da filial do Clínica Total vira unidade quando bate letra a letra com uma unidade do CRM ("ZONASUL" = "Zona Sul"); outras filiais ("WINNICOTT") não dizem a unidade. Com o filtro de unidade, horários de quem atende em mais de uma unidade sem unidade conhecida aparecem, mas não entram na contagem (`unitUncertain`).
- Filtro Serviço: o nome vindo do Clínica Total é ligado ao serviço do CRM por palavras (`settingsServiceOf`).
- Leitura do Clínica Total: até 30 páginas de 1.000 linhas; a tela avisa quando a lista vem cortada (`truncated`).
- Ligar profissionais mostra também os inativos no Clínica Total e tem busca por parte do nome.
- Painel da TV: link próprio sem login (`/tv/<token>`), feito em /painel → "Link da TV"; só o hash do token fica em `app_settings.owner_tv_link`.
- Avisos "falta preencher" em Configurações → Agenda e prontidão do Agente de IA exigem descrição dos serviços e endereço das unidades.
- Migration `20261221000000_platform_rls_initplan.sql`: políticas antigas com `(select auth.…())` e `is_manager`/`is_admin_or_manager` só para o servidor.

## 12/12/2026 — fila de revisão financeira Pix (Codex)

Na branch local `codex/cobranca-pix`, implementação adicional: permissão somente de leitura `billing:view` (administrador e gerente); rota Agenda → Revisão financeira para consultas realizadas pela agenda interna do CRM; consulta SQL privada com escopo da organização e paginação estável; valores e status existentes sem transformar ausência de confirmação em dívida. Valores não aplicáveis após mudança de paciente/serviço são omitidos e sinalizados. Nenhuma baixa, comprovante, cobrança, mensagem ou integração bancária foi adicionada à fila.

Verificações iniciais da fila: 1.081 testes Vitest, TypeScript, ESLint focalizado, build local com placeholders e QA de componente em navegador passaram. A função SQL foi validada em PostgreSQL descartável com fixtures sintéticas; não houve validação autenticada com banco real, replay completo de migrations, deploy ou aplicação da migration hospedada. A tela ainda não filtra pelo marco de início da cobrança automática; portanto não deve ser usada para gerar cobranças. O commit seguinte adiciona o campo de data ainda vazio e a suíte completa mais recente passou com 1.082 testes.

Um campo de data foi acrescentado em Configurações → Agenda → Pagamento para registrar o primeiro dia elegível. Fica vazio por padrão; salvar a data não inicia cobranças. O marco real e a transição da agenda ainda precisam ser definidos.

Pendências: definir os perfis financeiros autorizados a confirmar recebimentos; a ação preexistente de pagamento antecipado usa `leads:edit` e não foi alterada. Definir o marco/corte e horário da cobrança automática, então implementar saldo idempotente, baixa auditada e integração Pix/WhatsApp somente após verificar provedor e acesso. Plano e execução atualizados em `docs/codex/CURRENT_TASK.md`, `_bmad-output/roteiro-execucao-cobranca-pix.md` e `docs/verticals/BILLING_REVIEW.md`.

## 12/12/2026 — perfil Financeiro e confirmação manual

O proprietário definiu que Financeiro e Administrador podem confirmar pagamentos, após a equipe comparar com o banco. Na branch local `codex/cobranca-pix`, foi adicionado o perfil Financeiro com permissão somente para ver a revisão e confirmar; Administrador também pode confirmar, gerente somente consultar. A navegação e as rotas do perfil Financeiro ficam restritas à revisão financeira. A ação existente de pagamento antecipado agora também exige `billing:confirm`. Na revisão, a ação aparece somente para agendamentos já marcados como pendentes e grava `paid_by`/`paid_at` nos campos existentes. Isso não liquida um saldo mensal agregado nem valida um Pix automaticamente.

TypeScript, ESLint focado e build local com variáveis Supabase fictícias passaram. Vitest não foi executado neste passo. ESLint geral encontrou um erro preexistente em `src/components/layout/DashboardShell.tsx:26` (atualização de estado síncrona dentro de efeito); o build também reportou avisos existentes de middleware, tamanho de gráficos durante geração e tracing dinâmico em `DistributorOrderService.ts`. Nenhum banco, Vercel ou serviço externo foi acessado; sem push, merge ou deploy. A data de corte, saldo mensal, relatório/baixa agregada, Bradesco, Pix e WhatsApp permanecem pendentes.

## 12/12/2026 — prévia de saldo mensal e confirmação integral

Continuação local em `codex/cobranca-pix`: nova tela `/financeiro/saldos` agrupa consultas de pagamento `Mensal` por paciente desde o corte configurado, usa o snapshot particular/plano de cada consulta e o dia de vencimento individual (padrão 5). Sem corte, não calcula. Dados inconsistentes bloqueiam totais confirmáveis. Financeiro e Administrador podem confirmar o valor integral depois de conferir o extrato; a RPC revalida configurações, paciente, consultas, presença e valores sob locks e atualiza os pagamentos em uma transação com `paid_by`/`paid_at`. Pagamento parcial, fatura persistida, Pix/QR, WhatsApp e Bradesco continuam pendentes.

TypeScript, ESLint focado e build com variáveis Supabase fictícias passaram depois da implementação da tela. Vitest não foi executado. A migration `20261226000000_platform_monthly_balance_preview.sql` não foi executada em PostgreSQL descartável nem no Supabase hospedado; o build não valida SQL. ESLint geral ainda tem o erro preexistente em `DashboardShell.tsx:26`. Nenhum dado real foi lido ou alterado; sem push, merge ou deploy.

## 12/12/2026 — Pix manual persistido por saldo mensal

Em resposta ao pedido de prosseguir com a implantação, a branch local `codex/cobranca-pix` agora inclui configuração dos dados públicos do Pix da clínica (chave, favorecido e cidade), geração do payload EMV com QR Code e registro imutável das consultas/valores de cada cobrança. Só pode haver uma cobrança estática aberta por paciente; reenvio reutiliza o mesmo código. Financeiro ou Administrador confirmam apenas os itens daquela cobrança depois de conferir o crédito integral. Atendimentos realizados após a emissão ficam para a cobrança seguinte. A data de vencimento segue o próximo dia individual configurado; se o dia não existir no mês, o código usa o último dia daquele mês, regra a confirmar antes de automatizar a operação.

Validação exclusivamente descartável: replay limpo de 114/114 migrations, `verify_platform_bootstrap.sql` PASS (67 tabelas, 83 políticas), funções financeiras executáveis somente por `service_role`, e cenário SQL sintético confirmou valores particular/plano, repetição idempotente, confirmação limitada aos itens emitidos e cobrança subsequente para novos atendimentos. TypeScript, ESLint focalizado e build com placeholders passaram; Vitest e QA autenticado não foram executados neste passo. Nenhum valor real foi cadastrado, nenhuma chave Pix real foi usada e nada foi aplicado ao Supabase hospedado.

Acesso ao GitHub e à API do Vercel foi confirmado para o repositório/projeto `crm-platform`. A branch `codex/cobranca-pix` foi enviada com o commit `0740e5f`; nenhum preview novo foi criado, e produção segue em `main` no commit `1aadc55`. A publicação de produção ainda requer merge humano e aplicação da migration hospedada. WhatsApp, Bradesco, comprovante, conciliação, pagamentos parciais, estornos e automação mensal continuam pendentes; as migrations da cobrança Pix permanecem fora do `main`.

## 12/12/2026 — separação do Pix do paciente e repasse do convênio

Nova alteração na branch `codex/cobranca-pix`: no cadastro de Agenda → Planos de saúde, cada serviço/convênio tem um único valor por sessão: quanto o plano efetivamente paga à clínica. O campo legado `price` é migrado pelo sanitizador para `clinicSessionPrice`. O controle de coparticipação por plano decide se esse mesmo valor entra no Pix do paciente. O padrão é desligado para todos os planos existentes e novos. O snapshot salva o valor devido pelo paciente em `amount_cents` e o valor do plano em `clinic_session_price_cents`; quando a coparticipação está ativa, ambos são iguais. O Pix mensal soma somente `amount_cents`, e cobranças de valor zero não são emitidas.

“PICS” na mensagem foi interpretado como “Pix” (método de pagamento); o código não contém categoria de serviço PICS. A regra de cálculo ficou definida: quando a coparticipação está ativa, o paciente paga via Pix o mesmo valor por sessão que a clínica recebe do convênio. Alterações da interface, tipos, snapshot e migrations ainda não foram testadas, aplicadas ao Supabase hospedado, implantadas em produção ou mescladas. A PR #62 segue draft até validação; os arquivos não rastreados `.agents/`, `_bmad-output/`, `_bmad/` e `skills-lock.json` pertencem ao usuário e permanecem intocados.

## 14/12/2026 — conciliação Pix publicada e envio manual via WhatsApp em andamento

A PR #65 publicou **Financeiro → Conciliação Pix** em `crm-platform-alpha.vercel.app`, produção no commit `c0f7be4`. A CI de validação e a auditoria autenticada local passaram; a rota não consulta o Bradesco e o relatório não altera pagamentos.

Nova branch `codex/whatsapp-pix-notification` parte da `origin/main` `c0f7be4`. A tela de saldos mensais está sendo estendida para Financeiro/Administrador enviar manualmente o código Pix copia e cola pelo WhatsApp existente: Cloud API só dentro da janela de 24h; Evolution pela conexão cadastrada; sem possibilidade de API, link `wa.me` preparado para a equipe revisar e enviar. O usuário precisa confirmar número e autorização antes da ação. Envio automático recorrente, template Meta Pix, integração Bradesco, captura/leitura de comprovante e mudanças no status de pagamento não fazem parte deste bloco. Nenhum envio real foi executado nem dado de paciente foi consultado. `tsc`, ESLint focado e build passaram localmente; CI ainda pendente. Nenhum envio real foi executado e nenhuma cobrança foi baixada.


## 14/12/2026 — comprovantes Pix publicados; envio automático por WhatsApp em implementação

A PR #70 (`codex/pix-proof-review`) foi mergeada como `69105ac` e publicada na Vercel. Os gates `validate`, E2E autenticado local e validação pós-merge passaram. A migration `20261230000000_platform_monthly_pix_receipts.sql` foi aplicada pelo SQL Editor após falha de conectividade TCP do executor; consultas somente de leitura confirmaram a tabela e o bucket privado (limite 8 MB, imagem/PDF). Nenhum comprovante foi recebido, enviado a IA ou usado para validar pagamentos.

A branch atual `codex/monthly-pix-whatsapp-automation` implementa o próximo item do P2. Os dois controles de automação permanecem desligados por padrão; cada paciente deve ter autorização registrada por Financeiro/Admin e vinculada ao telefone autorizado. Cloud API usa texto na janela de 24h ou modelo Meta configurado e aprovado fora dela; Evolution usa a conexão da organização. Uma tentativa ambígua ou falha vai para revisão e não é repetida automaticamente. A implantação não fará envio real. Bradesco, pagamentos parciais/estornos e marco de início da agenda CRM continuam pendentes; nenhum corte ou dados Pix reais foram configurados.

## 15/12/2026 — solicitação financeira e QR Pix bancário

Implementado na branch `codex/pix-finance-qr-workflow`, baseada no SHA `058927609c699e876c1080898083504eb23f11c3`: perfis recebedores sanitizados por organização, fila financeira com snapshot de paciente/consultas/valor/perfil, parser offline de Pix estático BRL com CRC e valor/recebedor fixos, registro transacional do código na cobrança existente, QR para WhatsApp Cloud/Evolution e entrega manual revisável. O estado `open/paid` da cobrança segue como única fonte de liquidação. `sendAutomaticMonthlyPixCharge` não foi alterado para mídia; não há conexão bancária.

Gates locais: TypeScript, ESLint focalizado, build com placeholders e diff-check passaram; avisos de middleware, dimensões dos gráficos e tracing dinâmico permanecem. O teste existente `test/whatsapp.test.ts` passou (11 casos) após corrigir a recuperação quando o registro de tentativa falha; nenhum teste foi adicionado. A migration `20270101000000_platform_monthly_pix_requests.sql` passou por replay focado em PostgreSQL 17 descartável, sem rede externa nem linhas de paciente; catálogo confirmou RLS, privilégios e execução das RPCs somente por `service_role`. Esse não foi um replay limpo de todas as 114 migrations. Sem apply hospedado, deploy, merge ou mensagem real. Permanecem pendentes QA autenticado e aceite visual humano. Ficam fora: integração bancária, QR somente imagem, Pix dinâmico, pagamentos parciais e estornos.
