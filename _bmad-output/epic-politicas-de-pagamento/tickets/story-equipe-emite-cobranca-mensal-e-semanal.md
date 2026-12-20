---
tracker_id: ""
id: 2
type: story
title: "A equipe emite a cobrança mensal e semanal com tudo em aberto, escolhendo as sessões"
parent: epic-politicas-de-pagamento
covers: [REQ-12, REQ-13, REQ-14, REQ-22, REQ-15, REQ-16, REQ-17, REQ-18, REQ-20, REQ-25, REQ-26]
okrs: [OKR-1, OKR-2]
invariants: [INV-1, INV-2, INV-3, INV-4, INV-5]
context:
  - src/services/MonthlyBillingPreviewService.ts
  - src/config/monthly-billing.ts
  - supabase/migrations/20261227000000_platform_monthly_pix_charges.sql
  - docs/verticals/BILLING_REVIEW.md
after: [1]
assignee: ""
refined: true
hitl: true
risk: high
---

# A equipe emite a cobrança mensal e semanal com tudo em aberto, escolhendo as sessões

## Description

No dia da política semanal ou mensal, o sistema prepara a cobrança com todas as consultas cobráveis em aberto. A equipe pode desmarcar sessões, a nova cobrança substitui a anterior sem apagá-la e um relatório de ciclo mede as duas metas. Uma pessoa confere a primeira emissão real antes de ligar a emissão automática.

## Requirements

- **REQ-12 — Semanal:** WHEN the configured payment weekday arrives for a weekly patient, the system shall prepare a charge for that patient.
- **REQ-12 — Mensal:** WHEN the configured day of the month arrives for a monthly patient, the system shall prepare a charge for that patient.
- **REQ-13 — Tudo em aberto:** WHERE the scope is all open, the charge shall include every chargeable, unpaid appointment up to the charge date.
- **REQ-14 — Seleção pela equipe:** Before issuing a charge, the system shall let authorized staff deselect appointments.
- **REQ-22 — Total recalculado:** WHEN staff deselect an appointment, the system shall recalculate the charge total.
- **REQ-15 — O restante fica aberto:** Appointments deselected by staff shall remain open and eligible for the next charge.
- **REQ-16 — Substituição:** WHEN a new charge includes appointments of an open charge, the system shall mark the earlier charge replaced.
- **REQ-17 — Pix antigo pago:** IF a payment is confirmed against a replaced charge, THEN the system shall let finance settle that charge's appointments.
- **REQ-17 — Saldo recalculado:** WHEN finance settles a replaced charge, the system shall recalculate the open balance of that patient.
- **REQ-18 — Sem repetição:** IF a trigger runs twice for the same appointments, THEN the system shall issue only one charge.
- **REQ-25 — Presença desfeita:** WHEN staff undo an attendance already charged, the system shall cancel the unpaid charge and rebuild it without that appointment.
- **REQ-26 — Presença desfeita e paga:** IF staff undo an attendance in a paid charge, THEN the system shall send that charge to finance review.
- **REQ-20 (OKR-1, OKR-2) — Relatório de ciclo:** WHEN a charge cycle finishes, the system shall record chargeable-open and charged counts.
- **REQ-20 (OKR-2) — Dupla:** WHEN a charge cycle finishes, the system shall record every appointment found in two active charges.

## Invariants & Boundaries

- Binding invariants: `INV-1` (só a equipe escolhe), `INV-2` (regra única do A1), `INV-3` (sem cobrança em dobro), `INV-4` (sem total parcial), `INV-5` (histórico preservado)
- Must not change: Pix estático, baixa manual por Financeiro/Administrador e conciliação por OFX.
- Must not change: consultas do Clínica Total continuam fora da cobrança.

## Verification

| Case / ID | Input / Condition | Expected Observable Output | Check Method |
| --- | --- | --- | --- |
| REQ-12 | Dia semanal e dia mensal chegam para pacientes de teste | Uma cobrança por paciente, com a data da política | Teste de serviço com relógio controlado |
| REQ-13 | Paciente com 5 consultas cobráveis em aberto | Cobrança com as 5 e o total correto | Teste de serviço e de banco |
| REQ-14, REQ-22, REQ-15 | Equipe desmarca 2 das 5 | Total recalculado; as 2 continuam abertas e entram na cobrança seguinte | Teste de ação e de interface |
| REQ-16, INV-5 | Segunda cobrança para o mesmo paciente | A primeira fica substituída e continua gravada com seu código | Teste de banco |
| REQ-17 | Pagamento confirmado no código antigo | O Financeiro baixa as sessões daquele código; o saldo é recalculado | Teste de banco e de ação |
| REQ-25, REQ-26 | Presença desfeita em consulta já cobrada, sem pagamento e com pagamento | Sem pagamento: cobrança cancelada e refeita sem a consulta; paga: vai para revisão | Teste de serviço |
| REQ-18, INV-3 | Gatilho executado duas vezes, e em paralelo | Uma única cobrança; nenhum atendimento em duas cobranças ativas | Teste de concorrência em PostgreSQL descartável |
| INV-4 | Uma consulta selecionada sem preço registrado | Nenhuma cobrança para o paciente; ele vai para revisão | Teste de serviço |
| REQ-20 | Ciclo com consulta excluída pela equipe | O relatório mostra a diferença como exclusão registrada | Teste de serviço |
| INV-1 | Superfícies do paciente (portal, proposta pública, WhatsApp) | Nenhuma permite escolher sessões | Revisão e teste de rotas |

Verify: com duas cobranças em sequência para o mesmo paciente, a segunda substitui a primeira, nenhum atendimento aparece em duas cobranças ativas e o relatório de ciclo mostra zero diferença não justificada.

## References

- parent — _bmad-output/epic-politicas-de-pagamento/epic-politicas-de-pagamento.md, seções Requirements e Invariants
- code — src/services/MonthlyBillingPreviewService.ts; supabase/migrations/20261227000000_platform_monthly_pix_charges.sql
- doc — docs/verticals/BILLING_REVIEW.md, seção Saldos mensais

## Notes

- Source conflict: a função de emissão atual exige que a cobrança contenha exatamente todas as consultas em aberto e a tabela permite um único Pix aberto por paciente; isso contradiz REQ-14 e REQ-16. Esta história muda essas regras (nova migration, bloco crítico).
- Waits on o bloco A1 (regra de consulta cobrável, PR #77) porque INV-2 usa a regra dele, e no A2 (aplicação automática de crédito), porque o crédito altera o total.
- Decision (2026-12-17): pagar por um código antigo substituído só gera baixa nas sessões daquele código; a nova cobrança é recalculada (REQ-17).
- Risk high: dinheiro e migration. Verificação além dos critérios: replay completo de migrations com concorrência real e uma emissão sintética completa em ambiente descartável, antes de ligar a emissão automática (hoje desligada por padrão).
- Decision (2026-12-18): telas aprovadas em [EXPERIENCE.md](../ux-epic-telas-politicas-e-cobranca/EXPERIENCE.md).
- Decision (2026-12-18): a emissão automática fica desligada no início; toda cobrança passa por conferência da equipe antes de sair (REQ-14). Antes de ligar a automação, decidir se ela emite sem conferência.
- Decision (2026-12-18): sessão sem preço pode ser desmarcada; continua em aberto e vai para revisão. Baixa em código antigo refaz o Pix atual (REQ-17).
- Desenho técnico (Winston) recomendado, pela migration e pela mudança do contrato de emissão.
