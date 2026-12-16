# Tarefa atual

Resumo em 16/12/2026, conferido contra o GitHub nessa data. O texto anterior, com as evidências de cada item, está em `docs/history/2026-12-16-CURRENT_TASK.md`.

## Entregue no `main`

- P0: importação limpa e certificação da base (PR #1).
- UX1: nova interface, etapas 1 a 3 (PRs #8 a #10).
- P1: vocabulário do negócio por organização (`docs/handoff/VOCABULARY.md`).
- P2: cobrança Pix mensal, relatório e conciliação, envio manual e automático (desligado) por WhatsApp e recepção de comprovantes (PRs #62, #64, #65, #69, #70, #71).
- P3: solicitação financeira e QR Pix bancário (PR #73). A migration `20270101000000` foi aplicada no Supabase real pelo proprietário.

## PRs abertas (escopo não verificado neste resumo)

- #75: time de agentes.
- #74: conciliação Pix por OFX e ciclo de cobrança. #72: apoio à conciliação com extrato OFX. Conferir sobreposição entre as duas.
- #68: agenda no celular e alertas. #67: aviso de paciente que passou para online. #66: profissional fecha horários da agenda.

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
