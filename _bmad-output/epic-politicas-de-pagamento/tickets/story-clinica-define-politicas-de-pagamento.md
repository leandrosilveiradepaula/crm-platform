---
tracker_id: ""
id: 1
type: story
title: "A clínica define políticas de pagamento e cada paciente tem uma"
parent: epic-politicas-de-pagamento
covers: [REQ-01, REQ-02, REQ-03, REQ-04, REQ-05, REQ-06, REQ-07, REQ-08, REQ-09, REQ-19, REQ-21, REQ-23, REQ-24]
okrs: []
invariants: []
context:
  - src/config/payment.ts
  - docs/verticals/BILLING_REVIEW.md
after: []
assignee: ""
refined: true
hitl: true
risk: medium
---

# A clínica define políticas de pagamento e cada paciente tem uma

## Description

O administrador cria e edita políticas de pagamento, cada paciente passa a ter uma e o texto livre atual é convertido. Quem ficar sem política aparece em um alerta para a equipe. Há uma pessoa envolvida: o proprietário confere a conversão dos pacientes existentes antes de ativar.

## Requirements

- **REQ-01 — Cadastro:** WHEN an administrator saves a payment policy, the system shall store it for the organization.
- **REQ-01 — Permissão:** IF a user who is not an administrator changes a payment policy, THEN the system shall refuse the change.
- **REQ-01 — Desativar:** WHEN an administrator deactivates a policy without patients, the system shall stop offering it for new patients.
- **REQ-24 — Desativar em uso:** IF an administrator deactivates a policy that has patients, THEN the system shall refuse the change.
- **REQ-02 — Gatilho:** The system shall require each policy to define exactly one trigger: after each session, at booking, weekly, or monthly.
- **REQ-03 — Escopo:** The system shall require each policy to define its scope: all open chargeable appointments, or only the triggering appointment.
- **REQ-04 — Dia semanal:** WHERE a policy is weekly, the system shall store a payment weekday chosen by the administrator.
- **REQ-23 — Segunda como padrão:** WHEN an administrator creates a weekly policy, the system shall preselect Monday as the payment weekday.
- **REQ-04 — Dia mensal:** WHERE a policy is monthly, the system shall store a payment day of the month chosen by the administrator.
- **REQ-05 — Dia do paciente:** WHERE a policy is monthly, the system shall let the team store a different payment day for one patient.
- **REQ-06 — Políticas iniciais:** WHEN the feature is enabled, the system shall create "Após a sessão", "Mensal" and "No agendamento" for the organization.
- **REQ-07 — Uma por paciente:** The system shall store exactly one payment policy for each patient.
- **REQ-08 — Conversão:** WHEN the feature is enabled, the system shall assign each patient the initial policy that matches the patient's current payment method.
- **REQ-08 — Sem correspondência:** IF a patient's payment method matches no policy, THEN the system shall leave that patient without a policy.
- **REQ-09 — Alerta:** IF a patient has no valid payment policy, THEN the system shall list that patient in the finance alert.
- **REQ-21 — Sem política, sem cobrança:** WHILE a patient has no valid payment policy, the system shall issue no charge for that patient.
- **REQ-19 — Troca de política:** WHEN the team changes a patient's policy, the system shall keep open appointments open and apply the new policy from the next trigger.

## Invariants & Boundaries

- Must not change: a "Mensal" patient keeps today's day and amounts until the new engine (story 2) is active.
- Must not change: payment confirmation, Pix codes and reconciliation stay as they are.

## Verification

| Case / ID | Input / Condition | Expected Observable Output | Check Method |
| --- | --- | --- | --- |
| REQ-01 | Administrador salva uma política; outro perfil tenta salvar | Política gravada; o outro perfil é recusado | Teste de ação e de RBAC |
| REQ-04 | Política semanal com dia configurado | O dia fica gravado e aparece ao reabrir | Teste de serviço |
| REQ-06 | Organização habilita o recurso | As três políticas iniciais existem | Teste de banco |
| REQ-08 | Pacientes com "Mensal", "Ao final de cada consulta", "No agendamento" e "outro texto" | Três recebem a política correspondente; o quarto fica sem política | Teste de banco com dados sintéticos |
| REQ-09, REQ-21 | Paciente sem política | Aparece no alerta do Financeiro e não gera cobrança | Teste de serviço e de interface |
| REQ-24 | Desativar política com e sem pacientes | Com pacientes: recusado; sem: desativada | Teste de serviço |
| REQ-23 | Criar política semanal | Segunda-feira vem selecionada | Teste de interface |
| REQ-19 | Paciente com consultas abertas troca de política | Consultas continuam abertas; a nova regra vale no próximo gatilho | Teste de serviço |

Verify: em organização de teste, o administrador cria uma política semanal com dia configurado, os pacientes antigos recebem a política correspondente, e um paciente com texto sem correspondência aparece no alerta e não recebe cobrança.

## References

- parent — _bmad-output/epic-politicas-de-pagamento/epic-politicas-de-pagamento.md, seção Requirements
- code — src/config/payment.ts (`methods`) e leads.payment_method, hoje texto livre

## Notes

- Decision (2026-12-17): a desativação é bloqueada enquanto houver pacientes na política (REQ-24).
- Decision (2026-12-17): o alerta de paciente sem política fica no Financeiro (REQ-09).
- Assumption: só o administrador edita políticas.
- Decision (2026-12-18): telas aprovadas em [EXPERIENCE.md](../ux-epic-telas-politicas-e-cobranca/EXPERIENCE.md). Incluem nome da política, conferência da conversão antes de ativar, último dia em mês curto, "só a consulta que disparou" indisponível em política semanal ou mensal, e o assistente de WhatsApp informando as políticas ativas.
- Risk medium: um erro na conversão deixa pacientes sem cobrança. Verificação adicional: contar, antes e depois da conversão, pacientes por política e sem política, e conferir o total.
- Decision (2026-12-19): só Administrador e Financeiro atribuem a política e mudam o dia de vencimento do paciente; a Recepção (papel `vendedor`) e o gestor só veem.
- Decision (2026-12-19): política semanal fica indisponível até a história 2 (adia o exemplo semanal de Verify). Política com pacientes não troca gatilho nem escopo.
- Decision (2026-12-19): paciente com política não volta a ficar sem; a primeira consulta antecipada vale mesmo sem política.
- Assumption: o alerta lista só quem tem consulta no CRM ou forma de pagamento preenchida.
