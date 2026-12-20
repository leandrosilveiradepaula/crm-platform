# Tarefa atual

Resumo atualizado em 20/12/2026. O texto anterior, com as evidências de cada item, está em `docs/history/2026-12-16-CURRENT_TASK.md`.

## Bloco em andamento: pagamento na agenda e cobran?a substitu?da

Dev: codex. A migration `20270112000000` substitui a cobran?a aberta quando uma consulta ? marcada como paga; o aplicativo tenta refazer as demais e preserva o c?digo antigo para confer?ncia. Pedidos banc?rios sem c?digo s?o cancelados ao mudar o saldo; cobran?as com c?digo banc?rio n?o s?o refeitas automaticamente e exigem a??o da equipe. Replay, CI, revis?o independente e merge humano devem ser acompanhados na PR draft.

## Bloco em andamento: planos de pagamento, entrega 3 (crítico)

Branch `claude/plan-whatsapp`, a partir do `main` com as entregas 1 e 2 (#86, já aplicadas no banco hospedado). Sem migration.

- **Feito:** o aviso por WhatsApp já não dependia do plano; agora recusa cobrança com consulta marcada como paga e não prepara link `wa.me` de cobrança já enviada ou em envio; o diálogo mostra o código Pix; o envio manual passou a exigir a autorização registrada na ficha para o telefone atual.
- **Verificado:** testes de envio por gatilho, recusa sem autorização, substituída/paga, repetição, outra organização e perfis; replay completo em PostgreSQL 16; tipos e Design System. As 6 falhas de teste (9 arquivos) no Windows já existiam no `main`.
- **A confirmar pelo proprietário:** a exigência no envio manual foi decidida pelo agente, sem resposta do coordenador. Na publicação, quem não tem autorização registrada deixa de receber até a equipe registrar.
- **Limite herdado:** marcar uma consulta como paga na agenda não substitui a cobrança aberta que a inclui; o envio é recusado, mas a cobrança precisa ser refeita pela equipe.
- **Não verificado:** interface em navegador real, envio por provedor real, QA autenticado.

## Entregas 1 e 2 (no `main`)

Branch `claude/payment-plans`, PR #86 mergeada, migrations `20270110000000` e `20270111000000`. Regra aprovada em 19/12/2026 (`desenho-planos-de-pagamento.md`, branch `claude/state-after-82`), que substitui o épico onde houver conflito. A PR #85 fica superada por esta.

- **Feito:** plano configurável; cobrança para qualquer plano (todos os gatilhos e unidades); tela única **Cobranças** com desmarcação, substituição e revisão; presença desfeita; emissão automática igual para todos, desligada; registro de ciclo (sem painel).
- **Verificado:** replay completo em PostgreSQL 16 descartável e teste OFX, tipos, lint, build e testes. 6 testes e 9 arquivos falham no Windows, iguais aos de antes da entrega 2.
- **Banco hospedado:** `20270110000000` e `20270111000000` aplicadas.
- **Não verificado:** interface em navegador real, QA autenticado, celular, tema escuro e aceite visual.
- **Limites:** cobrança por código do banco não é refeita sozinha; refazer após cancelamento não mostra aviso na tela.

## Estado em 18/12/2026

Resumo conferido contra o GitHub nesta data.

- **No `main`:** #76 (OFX, migration `20270102`), #66, #67 e #68 (migrations `20270105` a `20270107`), #77 (regra de consulta cobrável A1, migration `20270108`), #79 e #80 (time de agentes enxuto, regra de reserva por limite de uso, Codex em `gpt-6.1-terra`).
- **Banco hospedado (`crm-homologacao`):** em 18/12/2026, a pedido do proprietário, foram aplicadas pelo conector as migrations `20270102`, `20270105`, `20270106`, `20270107` e `20270108`, na ordem, com leitura de conferência (RLS ativo, execução negada a `anon`/`authenticated`, `appointments` sem linhas). O histórico foi renomeado para as versões dos arquivos. `20270103` e `20270104` seguem reservadas e não aplicadas. Alerta herdado: proteção de senhas vazadas desligada (só o proprietário liga).
- **Abertas:** #82 (acima) e #83 (BMAD planeja, Orca implementa; rascunho, aguarda merge do proprietário). Antigas, também abertas: #27, #7 e #3. A #78 já está no `main`.
- **Pendências do A1:** o banco aceita administrador e Financeiro para crédito/devolução; a tela só mostra ao administrador (decisão: somente administrador). Aviso de remarcação sem expiração automática nem tela de histórico; motivo da clínica sem lista no Financeiro. A2 (aplicar crédito automaticamente) não iniciado.
- **Reservadas:** `20270103` (privacidade de IA clínica, precisa de aceite do proprietário) e `20270104` (recibo/lembrete).
- **OFX:** decisão de LGPD sobre o nome do pagador em `bank_reference` pendente; menores R1 e R2 para uma PR futura.
- **Épico `epic-politicas-de-pagamento`** (em `_bmad-output/`): 3 histórias aprovadas e decisões de produto fechadas. Telas das histórias 1 e 2 aprovadas em 18/12/2026 (`ux-epic-telas-politicas-e-cobranca/`). Falta o desenho técnico (Winston). A história 1 não depende de outra; a história 2 espera a 1 e o A2.
- **Revisão diária automática:** pausada em 17/12/2026 por custo.

## Regras de cobrança confirmadas pelo proprietário

- Cobrar consultas realizadas e ainda em aberto; as anteriores ao marco de adoção da agenda CRM são cobradas manualmente.
- Vencimento individual, dia 5 por padrão; em mês curto, vence no último dia.
- Convênio: o Pix do paciente inclui o valor por sessão do serviço/plano somente se a coparticipação do plano estiver ligada (desligada por padrão). É o mesmo valor que a clínica recebe do convênio.
- Uma consulta nunca fica em duas cobranças ativas; o paciente pode ter mais de uma aberta. Reenvio reutiliza o código.

## Pendências

- Definir o marco de início da cobrança e cadastrar os dados Pix reais (ambos vazios; emissão e envio automáticos desligados).
- Confirmar se a migration `20261231000000` (envio Pix por WhatsApp) está aplicada no Supabase real: não há registro.
- Integração Bradesco; política e fluxo auditado de pagamento parcial, estorno e invalidação de Pix estático.
- QA autenticado após a emissão Pix e revisão visual humana das telas (P1 a P3).
- Clínica: integração de escrita com o Clínica Total e WhatsApp oficial (ver `docs/verticals/`).
- Stock check simulado herdado.

## Não autorizado

Escrita no CRM Infodive, novo projeto hospedado ou custo, deploy de produção, merge automático, integrações ou mensagens reais, dados reais de clientes. Exceções vigentes: ver `CLAUDE.md`.
