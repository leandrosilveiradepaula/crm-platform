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

# P2 — Cobrança mensal Pix da clínica (emissão publicada; ativação e envio automático pendentes)

Autorizado pelo proprietário nesta conversa. Regras confirmadas: cobrar consultas realizadas ainda em aberto; consultas anteriores ao marco futuro de adoção da agenda CRM serão cobradas manualmente. O vencimento individual varia por paciente e é dia 5 por padrão. Pagamento por Pix é realizado pelo paciente; financeiro deve comparar com o banco antes de confirmar. Emissão mensal manual e automática opcional estão publicadas. A emissão automática continua desligada; a data inicial e os dados Pix reais da clínica não foram configurados. O envio manual de Pix pelo WhatsApp está publicado; o envio automático está em implementação, desligado por padrão e condicionado à autorização registrada por paciente. Bradesco segue sem integração.

Regra de valores dos convênios (12/12/2026): o Pix do paciente soma o valor particular dos atendimentos particulares e, para atendimentos por convênio, inclui o valor por sessão cadastrado para aquele serviço/plano somente quando a coparticipação do plano está ativada. Esse é o valor efetivamente recebido pela clínica do convênio e o mesmo valor cobrado do paciente via Pix quando a opção está ligada; não há um segundo valor separado de coparticipação. O total do plano é a soma dos valores das consultas realizadas e ainda não pagas. O botão começa desligado em todos os planos, inclusive os já cadastrados. A palavra “PICS” foi interpretada como “Pix” no contexto da mensagem; não foi encontrada uma categoria de serviço PICS no código.

## Estado publicado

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
- [x] No PR #64, `validate`, build do preview Vercel e E2E local autenticado passaram. A auditoria E2E percorreu a matriz de 23 rotas; as capturas não foram comparadas manualmente com referências privadas.
- [x] Validar as migrations em PostgreSQL descartável, com replay limpo de 114/114 arquivos, verificador de bootstrap aprovado (67 tabelas e 83 políticas) e permissões das RPCs conferidas: somente `service_role` executa; `anon` e `authenticated` não leem as tabelas financeiras.
- [x] Aplicar as migrations `20261228000000` e `20261229000000` ao Supabase de produção e publicar a emissão automática desligada por padrão. Nenhuma cobrança Pix ou baixa de pagamento foi criada pela implantação.
- [x] A implantação incluiu uma migration que mapeia os rótulos antigos de cancelamento `Valor`, `Horário não serve mais` e `Imprevisto ou saúde` para as categorias atuais. Nenhuma cobrança Pix ou baixa de pagamento foi criada durante a implantação.
- [x] Preparar configuração da chave Pix, nome do favorecido e cidade; gerar payload Pix estático com valor/TxID e QR Code. Emissão registra valor, consultas incluídas, payload e vencimento.
- [x] Impedir duplicação: uma cobrança Pix aberta por paciente; reenvio reutiliza o mesmo código. Confirmação financeira liquida somente as consultas daquela cobrança, preservando atendimentos feitos depois da emissão para uma cobrança posterior.
- [x] Cadastrar um valor por serviço/plano: o que a clínica recebe do convênio por sessão. O botão por plano decide se esse mesmo valor também entra no Pix do paciente. Planos existentes recebem coparticipação desligada por padrão.
- [x] Definir o comportamento manual em meses curtos: dia escolhido maior que o último dia do mês vence no último dia daquele mês.
- [x] Implementar emissão automática diária opcional de Pix mensal, desligada por padrão, com vencimento individual (dia 5 como padrão), recuperação de execução atrasada durante o mês do vencimento, proteção de uma emissão por ciclo e validação transacional do saldo e dos dados Pix no banco. A emissão não envia WhatsApp nem confirma pagamento; uma cobrança aberta ou qualquer dado financeiro que exija revisão impede nova emissão.
- [ ] Definir a data efetiva de início/corte e concluir a adoção da agenda CRM; o campo de configuração está vazio por padrão e os atendimentos antigos continuam manuais.
- [x] Implantar as migrations e publicar a emissão automática como opção desligada; ativar continua sendo uma decisão do administrador depois de cadastrar o marco de início e os dados Pix reais. PR #64; produção no commit `87bf6dd`.
- [x] Publicar o relatório **Conciliação Pix**: filtros por vencimento e situação, resumo do período, CSV e confirmação manual somente depois de conferir o crédito integral no banco. PR #65, produção `c0f7be4`; a tela não recebe extrato nem confirma pagamentos pelo Bradesco.
- [x] Publicar o envio manual de Pix pelo WhatsApp. PR #69, produção no commit `a61b0d3`: Administrador/Financeiro confirmam número e autorização antes de enviar. A API Cloud só envia texto dentro da janela de 24 horas; fora dela (ou sem conexão), o CRM prepara um link `wa.me` para a pessoa revisar e enviar manualmente. Evolution usa a conexão da organização. O conteúdo é o código copia e cola; não confirma pagamento.
- [x] Receber comprovantes de Pix pelo WhatsApp e encaminhá-los à fila Financeira. PR #70, produção no commit `69105ac`: captura imagem/PDF com legenda que identifique “comprovante” para uma cobrança mensal aberta; arquivo em bucket privado; Financeiro/Administrador podem solicitar leitura manual por IA após confirmação explícita. A IA sugere valor/data/IDs e não dá baixa. Migration `20261230000000` aplicada; tabela verificada via API e bucket confirmado privado. CI de validação e E2E autenticado passaram. Nenhum comprovante real foi recebido ou enviado à IA.
- [ ] Próxima rodada: depois que o paciente pagar por Pix, enviar o comprovante e o Financeiro conferir o crédito e registrar a baixa, o CRM deve gerar e enviar ao paciente um recibo de pagamento. Nunca enviar o recibo apenas por receber ou ler o comprovante; atrelar geração/envio à baixa confirmada, com auditoria, idempotência e estado de entrega. Definir durante o desenho se é recibo simples de quitação ou documento fiscal.
- [ ] Próxima rodada: se a cobrança Pix continuar aberta após o vencimento, lembrar o paciente pelo WhatsApp. Antes de cada envio, conferir novamente o estado da cobrança; parar assim que houver baixa, respeitar o consentimento e registrar tentativas/entrega sem duplicação. Definir carência, cadência, limite de lembretes e modelo aprovado da mensagem antes de ativar.
- [x] Publicar o envio automático opcional das novas cobranças por WhatsApp, desligado por padrão. PR #71 (merge `0589276`): consentimento por paciente e telefone, idempotência e tratamento de entrega incerta; nenhuma mensagem real foi enviada pela publicação.
- [ ] Integrar diretamente com o Bradesco para verificar créditos. Essa conexão fica para a segunda onda; a etapa OFX está em desenvolvimento em `codex/clinic-ofx-private-reconciliation`, com armazenamento privado e conferência manual.
- [ ] Definir política e fluxo auditado para pagamentos parciais, estornos e invalidação de Pix estático; hoje só se confirma o valor integral e o Pix aberto não expira automaticamente.
- [ ] Fazer QA autenticado na interface após a nova emissão Pix e revisar visualmente as telas com a equipe.

Nenhuma cobrança, comprovante ou pagamento de paciente foi usado para validação, e nenhuma mensagem real de cobrança foi enviada. A emissão automática e o envio automático opcional pelo WhatsApp estão publicados e desligados por padrão. O marco para incluir consultas novas e os dados Pix reais da clínica continuam sem configuração. A conciliação Pix, envio manual, envio automático opcional e recepção/leitura assistida de comprovantes estão publicados. A conexão direta ao Bradesco fica para a segunda onda; pagamentos parciais e estornos seguem pendentes.

# P3 — Solicitação financeira e QR Pix bancário

Status em produção/main `947f140` (PR #73): a migration `20270101000000` foi aplicada pelo proprietário no Supabase real e a captura confirmou sua inclusão no histórico após `COMMIT`. O fluxo acrescenta perfis recebedores por organização sem credenciais, snapshots imutáveis da solicitação, validação offline de código Pix estático, vínculo transacional com a cobrança mensal existente e registro separado das tentativas de entrega. Financeiro/Administrador iniciam, colam, enviam e confirmam; apenas a confirmação após conferência bancária liquida a cobrança.

- [x] Perfis ativos/inativos sanitizados no serviço de pagamentos; `pixRecipient` legado continua alimentando emissão interna e automática.
- [x] QR bancário estático validado no servidor por tamanho, CRC, forma estática, BRL, valor e recebedor; saldo é revalidado na RPC antes da cobrança.
- [x] Envio manual por Cloud/Evolution inclui QR com código em legenda; alternativa manual entrega QR baixável e link para revisão. Falha ambígua exige conferência explícita.
- [x] Atualizados os estados da fila e o relatório de conciliação para identificar Pix originado no banco.
- [x] Replay focado da migration `20270101000000_platform_monthly_pix_requests.sql` em PostgreSQL 17 descartável, após as migrations relevantes de cobrança/WhatsApp; catálogo confirmou RLS, grants e RPCs restritas a `service_role`. Não foi um replay completo das 114 migrations nem incluiu registros de paciente.
- [x] QA automatizado no workflow GitHub Actions `CRM B4 real local authenticated QA`, run [49602022560](https://github.com/leandrosilveiradepaula/crm-platform/actions/runs/49602022560), SHA `75a0ab9ac45be6cb9657b09f0369fea1ee023695`: replay das migrations no Supabase descartável, verificações de bootstrap/segurança, usuários e dados sintéticos locais, build e matriz autenticada de 4 perfis e 23 rotas em desktop/mobile e claro/escuro passaram. O stack foi descartado ao fim. Isso não exercitou banco real, WhatsApp, Bradesco ou envio de cobrança.
- [ ] Revisão visual humana das capturas e aceite da PR. O artefato do workflow mostra as telas de saldos e conciliação com estado vazio; a tela de saldos informa que o marco de início ainda não foi configurado. A revisão automática não substitui aceite visual da equipe.

Em 15/12, o usuário aplicou esta migration no Supabase real pelo SQL Editor. A captura enviada mostra a versão `20270101000000` registrada após `COMMIT`, confirmando a conclusão do script. A conexão DB do executor permanece recusada, então o agente não fez a escrita. Foi preparado o arquivo [apply_20270101000000_platform_monthly_pix_requests.sql](apply_20270101000000_platform_monthly_pix_requests.sql), com a migration original byte a byte, transação, trava contra execução duplicada e registro da versão para uso manual no SQL Editor.

Limites em produção: sem API bancária, leitura de QR por imagem, envio real durante QA, pagamento parcial ou estorno. A migration hospedada foi aplicada pelo usuário e a versão está registrada. A revisão visual humana da versão publicada ainda está pendente.

# P4 — OFX privado e proteção dos dados clínicos

Em desenvolvimento na branch `codex/clinic-ofx-private-reconciliation`, baseada no `main` publicado `947f140`. A antiga branch `codex/ofx-bank-statement-assist` permanece intocada com suas alterações locais.

- [x] Migrar a leitura OFX para armazenamento privado do arquivo completo, contas bancárias múltiplas por organização, prevenção de reimportação idêntica, sugestões por TxID/valor e confirmação atômica que associa um crédito a uma única cobrança aberta.
- [x] Bloquear envio de conversas, texto livre e áudio clínico a IA externa, pois ainda não há desidentificação verificável; preservar o teste de conexão usando somente conteúdo fixo sem dados de pacientes.
- [x] Preparar as migrations `20270102000000_platform_pix_ofx_reconciliation.sql` e `20270103000000_platform_clinic_ai_privacy_status.sql`.
- [ ] Aplicar essas migrations ao Supabase, revisar o fluxo autenticado de Financeiro/Admin e aceitar visualmente a tela.
- [ ] Definir retenção clínica, data de corte da Agenda do CRM, política de pagamentos parciais/estornos e regra de expiração/cancelamento de Pix.
- [ ] Construir desidentificação clínica verificável antes de reativar IA externa para conteúdo de organizações clínicas.

Não inclui conexão técnica com o Bradesco nesta onda. A integração direta fica para a segunda onda, conforme decisão do proprietário.
