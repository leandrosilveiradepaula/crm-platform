---
tracker_id: ""
id: 3
type: story
title: "A cobrança nasce após a sessão e no agendamento"
parent: epic-politicas-de-pagamento
covers: [REQ-10, REQ-11]
okrs: [OKR-1]
invariants: [INV-1, INV-2, INV-3, INV-4]
context:
  - src/services/SchedulingService.ts
  - docs/verticals/BILLING_REVIEW.md
after: [2]
assignee: ""
refined: false
hitl: false
risk: medium
---

# A cobrança nasce após a sessão e no agendamento

## Description

Ao marcar a presença, o paciente de política após a sessão recebe a cobrança de tudo o que está em aberto. Ao agendar, o paciente de política no agendamento recebe a cobrança só da consulta nova.

## Requirements

- **REQ-10 — Após a sessão (presença):** WHEN the team marks an appointment attended for an after-session patient, the system shall prepare a charge.
- **REQ-10 — Após a sessão (falta):** WHEN the team marks an appointment as a no-show for an after-session patient, the system shall prepare a charge.
- **REQ-10 — Tudo em aberto:** WHERE the scope is all open, the charge for an after-session patient shall include every chargeable, unpaid appointment up to that date.
- **REQ-11 — No agendamento:** WHEN an appointment is booked for an at-booking patient, the system shall prepare a charge for that appointment only.
- **REQ-11 — Sem outras consultas:** IF an at-booking patient has other unpaid appointments, THEN the system shall leave them out of the booking charge.

## Invariants & Boundaries

- Binding invariants: `INV-1` (só a equipe escolhe), `INV-2` (regra única do A1), `INV-3` (sem cobrança em dobro), `INV-4` (sem total parcial)
- Must not change: a seleção de sessões, a substituição de cobranças e o relatório de ciclo (história 2) valem também para estes gatilhos.

## Verification

| Case / ID | Input / Condition | Expected Observable Output | Check Method |
| --- | --- | --- | --- |
| REQ-10 | Presença marcada de paciente após a sessão com 3 consultas abertas | Cobrança com as 3 consultas em aberto e a de hoje | Teste de serviço |
| REQ-10 | Falta sem aviso marcada | A falta entra na cobrança pela regra do A1 | Teste de serviço |
| REQ-11 | Triagem agendada, com outra consulta antiga em aberto | Cobrança só da consulta nova | Teste de serviço |
| INV-3 | Presença marcada duas vezes ou desfeita e refeita | Nenhum atendimento em duas cobranças ativas | Teste de concorrência |

Verify: ao marcar presença de um paciente após a sessão, a cobrança inclui todas as consultas cobráveis em aberto; ao agendar um paciente no agendamento, a cobrança inclui só a consulta nova.

## References

- parent — _bmad-output/epic-politicas-de-pagamento/epic-politicas-de-pagamento.md, seção Requirements
- story — _bmad-output/epic-politicas-de-pagamento/tickets/story-equipe-emite-cobranca-mensal-e-semanal.md

## Notes

- Open question: se a presença for desfeita depois de a cobrança ter sido emitida, a cobrança é cancelada, mantida ou vai para revisão? Dono: proprietário.
- Open question: a cobrança no agendamento é emitida ao agendar, ou ao confirmar o agendamento? Dono: proprietário.
