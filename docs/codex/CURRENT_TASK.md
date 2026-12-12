# UX1 — Nova interface (etapas 1 a 3)

Status: etapa 1 (menu, cor e tela Hoje) integrada na PR #8; etapa 2 (Conversas com ficha fixa e Jornada em três fases) na PR #9. Etapa 3 (tela Agenda) integrada na PR #10. Logo da organização no menu (envio em Configurações → Identidade) na branch `claude/project-thread-xswspz`, PR para revisão humana. Ver `docs/ux/NEW_INTERFACE.md`. Revisão final de temas e tamanhos na branch `claude/project-thread-xswspz`, PR para revisão humana.

# P0 — Importação limpa e certificação da base independente

Status: PR #1 merged into main. Next block in progress: configurable business vocabulary per organization (see "P1" below and `docs/handoff/VOCABULARY.md`).

Previous status: gates green on `platform/initial-import` (PR #1), awaiting human review and merge. Items marked [x] are implemented and verified by the destination CI on the PR head. Screenshot review by a person is still open: the agent environment cannot download CI artifacts. Start from current private destination main. Read CLAUDE.md and AGENTS.md.

Goal: transfer and adapt the existing application as one cohesive initial block, preserving the original.

## Deliverables and acceptance gates

- [x] Verify destination is private, origin read-only, pinned SHA and tree match the handoff. Use an isolated source checkout; never add the origin as a push remote.
- [x] Enumerate tracked files; classify include / adapt / exclude. Perform content-level credential and sensitive-data review, inspect binary assets and scripts; record sanitized path-based inventory. Use an explicit reviewed allowlist before committing anything. No copying origin Git history, dumps, secrets, linked metadata or private screenshots.
- [x] Import legitimate application sources, tests, lockfile, and reviewed documentation. Keep new governance files; reconcile old workflow paths/branch filters and avoid old deployment hooks.
- [x] Centralize identity/brand, environment variables and optional integrations; introduce placeholder-only configuration templates. Keep existing semantic Design System and functional behavior.
- [x] Prepare independent database configuration and migration baseline in the new repository, resolve duplicate migration version only in destination, verify deterministic fresh bootstrap in disposable environment. Verify final RLS, RPC grants and tenant isolation; report failures, do not hide them.
- [x] Rebuild the app and run existing automated tests, TypeScript and build. Preserve prior coverage (509 baseline tests, 458+33 prior real checks; explain any legitimate changes). Run real authenticated QA using four roles and two synthetic tenants, including commercial persistence, editor/public proposal/portal, orders, access boundaries, WCAG and responsive states. No calls to external services. No reliance on fabricated results or old screenshots as new evidence.
- [ ] Provide exact candidate SHA, source provenance, sanitized inventory, fresh test receipts, screenshot review, remaining limitations and a single human-reviewed PR. Keep draft until gates pass. Human merge only.
  - Done except the visual review of the CI screenshot artifact, which needs a person (see MEMORY.md).

## Not authorized

No writes to CRM Infodive, no new hosted project or production deployment, no credential access/copy, no real customer data, no feature expansion or clinical workflows, no automatic merge. Do not enable external integrations or paid resources. Do not certify the platform from source QA alone.

If external access is genuinely blocked, preserve completed work and request the minimum necessary action with a direct link. Do not create alternative projects or repeat routine approval requests.

# P1 — Vocabulário do negócio configurável por organização

Status: implemented on `claude/project-thread-40sws4`, separate PR, human merge only.

- [x] Inventory IT-reseller-specific visible vocabulary (hardware/software/licenses/distributor/manufacturer/part number/IBM/Lenovo/Ingram/Watson).
- [x] Central vocabulary with neutral default preset and opt-in IT reseller preset; per-organization overrides stored in `app_settings` (`vocabulary`), audited admin save, sanitized input.
- [x] Apply to catalog, deals, partners, companies, post-sales, handover, sales, commissions, leads, settings, web/PDF/DOCX/public proposals. Stored values and business rules unchanged.
- [x] Unit/source tests (`test/platform-vocabulary.test.ts`), typecheck, full test suite, build, proposal render.
- [ ] Human review of the PR and rendered screens in both presets.

Not in scope: clinical/segment specializations, new integrations, fixing inherited simulated stock check (recorded as pending).

# P2 — Cobrança mensal Pix da clínica (em desenvolvimento)

Autorizado pelo proprietário nesta conversa. Regras confirmadas: cobrar consultas realizadas ainda em aberto; consultas anteriores ao marco futuro de adoção da agenda CRM serão cobradas manualmente. O vencimento individual varia por paciente e é dia 5 por padrão. Pagamento por Pix é realizado pelo paciente; financeiro deve comparar com o banco antes de confirmar. Bradesco é a primeira integração a investigar. Nenhuma API de banco, WhatsApp ou chave Pix foi validada para produção.

Regra de valores dos convênios (12/12/2026): o Pix do paciente soma o valor particular dos atendimentos particulares e, para atendimentos por convênio, somente a coparticipação se o plano estiver configurado para incluí-la no Pix da clínica. Cada serviço/plano guarda separadamente a coparticipação do paciente por sessão e o valor por sessão que o convênio paga à clínica. O segundo valor é informativo da receita esperada e nunca compõe o Pix do paciente. O valor mensal da coparticipação é a soma das coparticipações configuradas nas consultas realizadas e ainda não pagas. O botão começa desligado em todos os planos, inclusive os já cadastrados. A palavra “PICS” foi interpretada como “Pix” no contexto da mensagem; não foi encontrada uma categoria de serviço PICS no código.

## Estado no candidato local

- [x] Guardar o valor registrado para a consulta sem substituir histórico por uma tabela atualizada.
- [x] Configurar preferência do dia de vencimento por paciente, com padrão 5.
- [x] Disponibilizar uma data explícita para separar consultas cobradas manualmente das futuras consultas elegíveis, sem ativar a cobrança automática ao salvá-la.
- [x] Implementar cálculo puro que encaminha dados ausentes ou ambíguos para revisão, sem gerar cobrança.
- [x] Criar fila de revisão financeira de consultas realizadas da agenda CRM, valores conhecidos e estado de pagamento existente. O endpoint usa a organização autenticada, paginação estável e função SQL sem acesso direto do navegador. Administrador, gerente e Financeiro podem consultar; vendedor e terapeuta não.
- [x] Autorizar somente Administrador e o novo perfil restrito Financeiro a confirmar pagamentos; gerente pode consultar, mas não confirmar. O perfil Financeiro vê apenas a revisão financeira, sem acesso à agenda completa, ficha de paciente, conversas ou configurações. Cada confirmação exige a conferência do extrato e grava o usuário e horário nos campos de pagamento existentes.
- [x] Disponibilizar a confirmação de um agendamento pendente dentro da revisão financeira. A ausência de confirmação continua sem ser tratada como dívida; a ação só aparece quando o status existente é `pending`.
- [x] A confirmação preexistente de pagamentos antecipados agora exige `billing:confirm`, em vez de `leads:edit`; os controles da interface também respeitam a permissão.
- [x] Criar a prévia de saldos mensais por paciente, limitada à forma de pagamento `Mensal`, à agenda do CRM e às consultas realizadas depois da data de início. Dia individual de vencimento é exibido, com padrão 5. Sem data de início configurada, o relatório não calcula saldos.
- [x] Permitir que Financeiro ou Administrador confirme um saldo mensal integral depois da conferência no banco. A operação compara novamente o paciente, a lista completa de consultas e o total; a atualização dos pagamentos é atômica e grava usuário e horário. Gerentes podem consultar, mas não confirmar.
- [x] Levar dados ausentes, leitura acima do limite, presença indefinida e preço/serviço divergentes para revisão, sem mostrar total confirmável para esses casos.
- [x] A função SQL da fila de revisão anterior foi validada em PostgreSQL descartável; as verificações anteriores de TypeScript, lint, suíte completa (1082 testes), build local e componente no navegador também são apenas da fila anterior.
- [x] Validar as migrations de prévia, confirmação e cobrança Pix em PostgreSQL descartável, com replay limpo de 114/114 arquivos, verificador de bootstrap aprovado (67 tabelas e 83 políticas) e permissões das RPCs conferidas: somente `service_role` executa; `anon` e `authenticated` não leem as tabelas financeiras.
- [x] Preparar configuração da chave Pix, nome do favorecido e cidade; gerar payload Pix estático com valor/TxID e QR Code. Emissão registra valor, consultas incluídas, payload e vencimento.
- [x] Impedir duplicação: uma cobrança Pix aberta por paciente; reenvio reutiliza o mesmo código. Confirmação financeira liquida somente as consultas daquela cobrança, preservando atendimentos feitos depois da emissão para uma cobrança posterior.
- [x] Separar a coparticipação do paciente do valor previsto do convênio por sessão e serviço; o botão por plano só inclui a coparticipação no Pix da clínica quando ligado. O valor previsto do convênio fica em campo próprio e não entra no Pix do paciente nem comprova recebimento. Planos existentes recebem coparticipação desligada por padrão.
- [ ] Confirmar com a clínica o comportamento de vencimentos em meses sem o dia escolhido antes de automatizar envios. No código atual, a data de vencimento manual usa o próximo dia configurado e limita dias inexistentes ao último dia do mês.
- [ ] Definir a data efetiva de início/corte e concluir a adoção da agenda CRM; o campo de configuração está vazio por padrão e os atendimentos antigos continuam manuais.
- [ ] Implementar geração automática mensal e envio de mensagens pelo WhatsApp; hoje o financeiro gera o Pix manualmente e encaminha o código ao paciente.
- [ ] Investigar integração com Bradesco e recepção/leitura assistida de comprovantes pelo WhatsApp. Não há confirmação bancária, upload ou leitura de comprovante implementados.
- [ ] Definir política e fluxo auditado para pagamentos parciais, estornos e invalidação de Pix estático; hoje só se confirma o valor integral e o Pix aberto não expira automaticamente.
- [ ] Confirmar se a coparticipação é um valor fixo por serviço e sessão, conforme o campo implementado, ou se a clínica aplica outro cálculo contratual. Nenhum percentual foi presumido.
- [ ] Fazer QA autenticado na interface após a nova emissão Pix e revisar visualmente as telas com a equipe.

Não conectar testes ou validação da interface aos dados financeiros reais. Replay, cenário SQL sintético, TypeScript, ESLint focalizado e build passaram localmente antes desta alteração; Vitest e QA autenticado da interface não foram executados neste passo. A branch `codex/cobranca-pix` está no GitHub na PR #62, ainda draft, no commit `42de1ed7f41abeb40ff2870cdb07c03b0f4cf1b3`; não há merge nem deploy da cobrança Pix. Vercel foi confirmado no projeto `crm-platform`; produção segue em `main` no commit `290d58a` (PR #61, deployment READY). As migrations da cobrança Pix não foram aplicadas ao Supabase hospedado. O marco de início continua indefinido e a cobrança automática, Bradesco e WhatsApp não estão ativos.
