---
tracker_id: ""
type: epic
title: "A clínica cobra cada paciente conforme a política de pagamento, com tudo o que está em aberto"
okrs: [OKR-1, OKR-2]
invariants: [INV-1, INV-2, INV-3, INV-4, INV-5]
sources:
  - docs/verticals/BILLING_REVIEW.md
  - docs/verticals/CLINIC_PIX_OFX.md
companions: []
refined: true
risk: high
---

# A clínica cobra cada paciente conforme a política de pagamento, com tudo o que está em aberto

## Description

Hoje só a política "Mensal" gera cobrança, e o cadastro de política é texto livre. Este épico faz a clínica criar e editar políticas de pagamento; cada política decide quando a cobrança nasce e o que ela inclui. Depende do bloco A1 (regra única de consulta cobrável, PR #77) e do A2 (aplicação de crédito).

## Outcome

A equipe da clínica emite, no dia certo de cada paciente, uma cobrança Pix com todas as consultas realizadas e não pagas, e escolhe quais cobrar quando o paciente não pode pagar tudo.

## OKRs

| ID | Measure | Baseline | Passable | Good | Excellent | How Measured | Owning Stories |
| --- | --- | --- | --- | --- | --- | --- | --- |
| OKR-1 | Consultas cobráveis em aberto incluídas na cobrança do dia da política | Só pacientes "Mensal" são cobrados | 100% das consultas cobráveis em aberto do paciente, por ciclo | 100% | 100% | Comparar, por ciclo, consultas cobráveis em aberto com as cobradas; qualquer diferença sem exclusão registrada pela equipe é falha | História 2 |
| OKR-2 | Cobranças em dobro do mesmo atendimento | Não medido; um Pix aberto por paciente impede o caso | 0 | 0 | 0 | Contar atendimentos presentes em mais de uma cobrança ativa, por ciclo | História 2 |

## Invariants

- **INV-1 — Só a equipe escolhe:** The system shall never let a patient choose which appointments are charged.
- **INV-2 — Regra única:** The system shall decide whether an appointment is chargeable only through the single chargeable-appointment rule of block A1.
- **INV-3 — Sem cobrança em dobro:** The system shall never include one appointment in two active charges.
- **INV-4 — Sem total parcial:** IF any selected appointment lacks a verified price, THEN the system shall issue no charge for that patient.
- **INV-5 — Histórico preservado:** The system shall never delete a replaced charge or its Pix code.

## Requirements

- **REQ-01 — Cadastro de políticas:** The system shall let an administrator create, edit and deactivate payment policies.
- **REQ-02 — Quando cobrar:** Each payment policy shall define one trigger: after each session, at booking, weekly, or monthly.
- **REQ-03 — O que cobrar:** Each payment policy shall define its scope: all open chargeable appointments up to the charge date, or only the triggering appointment.
- **REQ-04 — Dia de pagamento configurável:** WHERE a policy is weekly or monthly, the system shall let the clinic configure the payment weekday or day of month.
- **REQ-05 — Dia por paciente:** WHERE a policy is monthly, the system shall let the team set a different payment day for one patient.
- **REQ-06 — Políticas iniciais:** The system shall provide the policies "Após a sessão" (all open), "Mensal" (all open, day 5) and "No agendamento" (triggering appointment only).
- **REQ-07 — Uma política por paciente:** The system shall assign each patient exactly one payment policy.
- **REQ-08 — Migração do texto livre:** WHEN the feature is enabled, the system shall map existing free-text payment methods to the matching initial policies.
- **REQ-09 — Paciente sem política:** IF a patient has no valid payment policy, THEN the system shall list that patient in the finance alert.
- **REQ-21 — Sem política, sem cobrança:** WHILE a patient has no valid payment policy, the system shall issue no charge for that patient.
- **REQ-10 — Após a sessão:** WHEN the team marks an appointment attended or no-show for an after-session patient, the system shall prepare a charge.
- **REQ-11 — No agendamento:** WHEN an appointment is booked for an at-booking patient, the system shall prepare a charge for that appointment only.
- **REQ-12 — Semanal e mensal:** WHEN the configured payment weekday or day arrives, the system shall prepare a charge for the weekly or monthly patient.
- **REQ-13 — Tudo em aberto:** WHERE the scope is all open, the charge shall include every chargeable, unpaid appointment up to the charge date.
- **REQ-14 — Seleção pela equipe:** Before issuing a charge, the system shall let authorized staff deselect appointments.
- **REQ-22 — Total recalculado:** WHEN staff deselect an appointment, the system shall recalculate the charge total.
- **REQ-23 — Dia semanal padrão:** WHEN an administrator creates a weekly policy, the system shall preselect Monday as the payment weekday.
- **REQ-24 — Desativar em uso:** IF an administrator deactivates a policy that has patients, THEN the system shall refuse the change.
- **REQ-25 — Presença desfeita:** WHEN staff undo an attendance already charged, the system shall cancel the unpaid charge and rebuild it without that appointment.
- **REQ-26 — Presença desfeita e paga:** IF staff undo an attendance in a paid charge, THEN the system shall send that charge to finance review.
- **REQ-15 — O restante fica aberto:** Appointments deselected by staff shall remain open and eligible for the next charge.
- **REQ-16 — Cobrança substitui a anterior:** WHEN a new charge includes appointments of an open charge, the system shall mark the earlier charge replaced.
- **REQ-17 — Pix antigo pago:** IF a payment is confirmed against a replaced charge, THEN the system shall let finance settle that charge's appointments and recalculate the open balance.
- **REQ-18 — Sem repetição:** IF a trigger runs twice for the same appointments, THEN the system shall issue only one charge.
- **REQ-19 — Mudança de política:** WHEN a patient's policy changes, the system shall keep open appointments open and apply the new policy from the next trigger.
- **REQ-20 — Medição (OKR-1, OKR-2):** WHEN a charge cycle finishes, the system shall record chargeable-open and charged counts and any appointment in two active charges.

## Story Coverage Matrix

| Story | Chunky Vertical Slice | Requirements Covered | Binding Invariants | OKRs Moved |
| --- | --- | --- | --- | --- |
| **1** Políticas e vínculo | A clínica define políticas e cada paciente tem uma | REQ-01, REQ-02, REQ-03, REQ-04, REQ-05, REQ-06, REQ-07, REQ-08, REQ-09, REQ-19, REQ-21, REQ-23, REQ-24 | — | — |
| **2** Cobrança mensal e semanal | Tudo em aberto, seleção pela equipe, substituição e relatório de ciclo | REQ-12, REQ-13, REQ-14, REQ-22, REQ-15, REQ-16, REQ-17, REQ-18, REQ-20, REQ-25, REQ-26 | INV-1, INV-2, INV-3, INV-4, INV-5 | OKR-1, OKR-2 |
| **3** Após a sessão e no agendamento | Gatilhos por presença e por agendamento | REQ-10, REQ-11 | INV-1, INV-2, INV-3, INV-4 | OKR-1 |

## Done when

- Para cada política inicial, em organização de teste, uma consulta cobrável gera a cobrança no gatilho da política (OKR-1).
- Um relatório de ciclo mostra consultas cobráveis em aberto e cobradas sem diferença não justificada (OKR-1).
- Dois disparos do mesmo gatilho e uma cobrança que substitui outra deixam zero atendimentos em duas cobranças ativas (OKR-2, INV-3).
- A equipe desmarca sessões antes da emissão; as desmarcadas voltam na cobrança seguinte (REQ-14, REQ-15).
- Pacientes sem política aparecem em alerta e não recebem cobrança (REQ-09).
- A verificação independente e o QA autenticado no mesmo SHA aprovam o épico, sem confundir CI verde com aceite.

## Boundaries

- Non-goal: o paciente nunca escolhe as sessões; não há tela nem página pública para isso.
- Non-goal: integração bancária, Pix dinâmico e baixa automática; o Pix continua estático e a baixa é manual.
- Non-goal: consultas da agenda oficial do Clínica Total; só a agenda do CRM é cobrada.
- Non-goal: pagamento de valor parcial de uma sessão; a escolha é por sessão inteira.
- Touch point: regra de consulta cobrável (falta, cancelamento tardio, remarcação) — usada, não alterada aqui; owner: bloco A1 (PR #77).
- Touch point: aplicação automática de crédito e devolução — owner: bloco A2.
- Touch point: conciliação por OFX — mais cobranças abertas de mesmo valor aumentam sugestões ambíguas; owner: PR #76.

## References

- sources — docs/verticals/BILLING_REVIEW.md, seções de Saldos mensais e Pix
- sources — docs/verticals/CLINIC_PIX_OFX.md
- code — src/config/payment.ts (`methods`, `monthlyBilling`) e src/services/MonthlyBillingPreviewService.ts
- code — supabase/migrations/20261227000000_platform_monthly_pix_charges.sql (um Pix aberto por paciente)

## Notes

- Decision (2026-12-17): divisão em 3 histórias aprovada, e as três histórias aprovadas pelo proprietário na mesma data: (1) políticas e vínculo, (2) cobrança mensal e semanal com seleção e substituição, (3) gatilhos após a sessão e no agendamento. A ordem prova primeiro o caminho de maior risco (história 2), logo após a base.
- Source conflict: a emissão atual exige todas as consultas em aberto e permite um único Pix aberto por paciente, o que contradiz REQ-14 e REQ-16; a história 2 muda essas regras.
- Waits on o bloco A1 (PR #77) e o bloco A2 (crédito) porque INV-2 usa a regra do A1 e o crédito altera o total.
- Decision (2026-12-17): o épico cobre três gatilhos além do mensal e fica no mesmo bloco; A1 e A2 vêm antes ou junto.
- Decision (2026-12-17): consulta desmarcada ou remarcada com menos de 48 h (prazo configurado) nunca tem a cobrança abonada; remarcar dentro do prazo gera outra sessão cobrada. A regra mora no A1.
- Decision (2026-12-17): falta sem aviso é cobrada; cancelamento dentro do prazo é cobrado; convênio segue a mesma regra.
- Assumption: só administrador cria e edita políticas; a equipe com permissão financeira seleciona sessões.
- Assumption: cancelamento por motivo da clínica ou do profissional continua nunca cobrado.
- Decision (2026-12-17): dia semanal padrão é segunda-feira (REQ-23); o alerta de paciente sem política fica no Financeiro (REQ-09); política com pacientes não pode ser desativada (REQ-24).
- Decision (2026-12-17): presença desfeita depois da cobrança cancela a cobrança não paga e a refaz sem a consulta; se já paga, vai para revisão do Financeiro (REQ-25, REQ-26).
- Decision (2026-12-17): a cobrança "No agendamento" sai ao agendar; pagar por um Pix antigo já substituído só gera baixa nas sessões daquele código, e a nova cobrança é recalculada (REQ-16, REQ-17).
- Decision (2026-12-18): telas das histórias 1 e 2 aprovadas em [EXPERIENCE.md](ux-epic-telas-politicas-e-cobranca/EXPERIENCE.md); a emissão automática fica desligada no início, com conferência da equipe antes de cada cobrança, sessão sem preço pode ser desmarcada, baixa em código antigo refaz o Pix atual e "Saldos mensais" vira "Cobranças".
