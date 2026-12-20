# Tarefa atual

Resumo atualizado em 19/12/2026. O texto anterior, com as evidências de cada item, está em `docs/history/2026-12-16-CURRENT_TASK.md`.

## Bloco em andamento: politicas-pagamento (crítico)

Dev: codex. História 1 do épico `epic-politicas-de-pagamento`, branch `codex/payment-policies`, migration `20270109000000`. Telas aprovadas e emissão automática desligada no início (18/12/2026).

- **PR #82** (rascunho, código em `68fa6c9`). Revisão Opus: nenhum bloqueante no código. Replay das 125 migrations em PostgreSQL 16 descartável passou em cópia temporária ajustada; o `replay.py` commitado falha (trigger `on_auth_user_created` e revogação de escrita em `patient_monthly_due_preferences`).
- **Antes do merge:** corrigir o `replay.py` e repetir o replay.
- **Na publicação:** aplicar `20270109000000` junto com o deploy do código. Separados, salvar dia de vencimento e consentimento de WhatsApp quebra.
- **Não verificado:** QA autenticado, celular, tema escuro e aceite visual.
- **Telas aprovadas (18/12/2026):** histórias 1 e 2, em `_bmad-output/epic-politicas-de-pagamento/ux-epic-telas-politicas-e-cobranca/`.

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
- Uma cobrança Pix aberta por paciente; reenvio reutiliza o código.

## Pendências

- Definir o marco de início da cobrança e cadastrar os dados Pix reais (ambos vazios; emissão e envio automáticos desligados).
- Confirmar se a migration `20261231000000` (envio Pix por WhatsApp) está aplicada no Supabase real: não há registro.
- Integração Bradesco; política e fluxo auditado de pagamento parcial, estorno e invalidação de Pix estático.
- QA autenticado após a emissão Pix e revisão visual humana das telas (P1 a P3).
- Clínica: integração de escrita com o Clínica Total e WhatsApp oficial (ver `docs/verticals/`).
- Stock check simulado herdado.

## Não autorizado

Escrita no CRM Infodive, novo projeto hospedado ou custo, deploy de produção, merge automático, integrações ou mensagens reais, dados reais de clientes. Exceções vigentes: ver `CLAUDE.md`.
