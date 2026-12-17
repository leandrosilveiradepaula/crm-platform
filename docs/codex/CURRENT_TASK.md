# Tarefa atual

Resumo em 16/12/2026, conferido contra o GitHub nessa data. O texto anterior, com as evidências de cada item, está em `docs/history/2026-12-16-CURRENT_TASK.md`.

## Bloco em andamento: ofx-persistencia (crítico)

Dev: claude. Branch `claude/ofx-persistence`, migration `20270102000000`. Decisão do proprietário em 16/12/2026: guardar somente os créditos, sem o arquivo OFX. A #74 foi fechada. As migrations das #66, #67 e #68 passaram a `20270105`, `20270106` e `20270107` (conflitos com o `main` a resolver antes do merge).

## Entregue no `main`

- P0: importação limpa e certificação da base (PR #1).
- UX1: nova interface, etapas 1 a 3 (PRs #8 a #10).
- P1: vocabulário do negócio por organização (`docs/handoff/VOCABULARY.md`).
- P2: cobrança Pix mensal, relatório e conciliação, envio manual e automático (desligado) por WhatsApp e recepção de comprovantes (PRs #62, #64, #65, #69, #70, #71).
- P3: solicitação financeira e QR Pix bancário (PR #73). A migration `20270101000000` foi aplicada no Supabase real pelo proprietário.

## PRs abertas (escopo não verificado neste resumo)

- #72: apoio local à conciliação com extrato OFX (processado no navegador, BRL, sugestão por TxID/valor, confirmação manual). Pronta para revisão e merge humano.
- #74: conciliação Pix por OFX e ciclo de cobrança. Não fazer merge como está (ver decisão abaixo).
- #68: agenda no celular e alertas. #67: aviso de paciente que passou para online. #66: profissional fecha horários da agenda.

## Decisão sobre OFX (#72 x #74), 16/12/2026

Fazer o merge da #72 e dividir a #74: fechá-la e reabrir em três PRs, sobre a #72.

1. Persistência do OFX (`20270102`), mantendo os testes da #72 que a #74 descartou.
2. Política de IA para clínicas (`20270103`), que depende de aceite do proprietário.
3. Recibo e lembrete de Pix (`20270104`).

Corrigir antes de reabrir:

- Bloqueante: o recibo por WhatsApp não verifica `automaticPixWhatsAppEnabled` (conferido no código).
- Bloqueante: as três migrations não estão registradas em `test/platform-database-baseline.test.ts` (CI falha).
- Apontado pela revisão, não conferido: extratos sobrepostos podem quitar duas cobranças com o mesmo crédito; o lembrete D+1 não é enviado; guardar o OFX por 5 anos pede decisão de LGPD.
- Versões de migration repetidas: #66 (`20261230`) e #67 (`20261231`) colidem com o `main`; #68 (`20270102`) colide com a #74. Renumerar antes do merge.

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
