---
title: 'Expenses, cash flow, monthly result and DMED support report'
type: feature
ticket: ''
created: '2026-12-30'
status: built
baseline_revision: '5d42962'
route: full
route_source: auto
risk: medium
review: 'self'
review_source: 'no reviewer agent was requested'
lenses_ran: []
review_loop_iteration: 0
context:
  - 'docs/verticals/BILLING_REVIEW.md'
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** The clinic records money coming in but not its expenses, so it has no cash flow or monthly result, and the yearly DMED data has to be assembled by hand.

**Approach:** Add accounts payable, a Result screen (monthly result by competence, yearly cash flow by money date) and a DMED support report per payer, with CPF check digits validated. Success: the three screens match the bank statement credits, paid expenses, payouts and refunds of a synthetic month.

## Boundaries & Constraints

**Always:** private money is the bank statement credit linked to a charge (full or partial), dated by its posting day; health plan money is the settled value on its settlement day; organization isolation; `billing:view` reads, `billing:confirm` changes; DMED needs `billing:confirm`; money changes and DMED reads are audited before they happen; clinic vocabulary.

**Never:** bank API; change how payments are settled; recalculate closed payouts; stock or products; the official DMED import file; change LGPD erasure; change the Recebimentos ledger.

## I/O & Edge-Case Matrix

| ID | Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----|----------|--------------|---------------------------|----------------|
| R1 | Recurring expense | due 31/01, 3 months | 31/01, 28/02, 31/03, competence follows | more than 24 refused |
| R2 | Bad payment date | future or invalid day | nothing changes | message |
| R3 | Delete paid expense | paid | refused until reopened | message |
| R4 | Late conference | credit posted 31/12, confirmed 02/01 | counts in December and that year | — |
| R5 | Partials | two credits settle one charge | each counted once, on its day | — |
| R6 | Settled by patient credit | no bank credit | adds no money | — |
| R7 | DMED payer | guardian person / company / none | guardian / listed apart, excluded / patient | — |
| R8 | CPF missing or invalid | payer or patient | row kept, pending issue shown and exported | — |
| R9 | Plan refusal, refund | denied session; refund | refusal reduces the result; refund only in cash flow | — |
| R10 | Incomplete month | unpriced sessions, payouts not closed | counted and warned | — |
| R11 | Invalid CPF typed | patient or guardian form | not saved | message |

</frozen-after-approval>

## Code Map

- `supabase/migrations/20270206000000_platform_health_plan_batches.sql` -- ledger SQL pattern, `organization_time_zone`, settlements
- `supabase/migrations/20270108000000_platform_charge_rule.sql` -- `appointment_chargeable`, `no_show_chargeable`
- `pix_bank_statement_credits` (`matched_charge_id`, `posted_on`), `monthly_billing_charge_partials`, `appointment_refund_installments`, `professional_payouts` (`period_start`, `amount_cents` already net of deductions)
- `src/services/ProfessionalPayoutService.ts` -- session value: plan uses `clinic_session_price_cents`, private uses `amount_cents`
- `leads.cnpj` holds the patient CPF; `patient_financial_guardians` (`enabled`, `relationship`, `cpf`)
- `src/app/(dashboard)/leads/actions.ts` `applyContactModel`; `payment-preference-actions.ts` `saveFinancialGuardian`; `LeadFormModal.tsx`
- `src/services/PaymentLedgerService.ts` `csvCell`; `src/lib/financial-audit.ts`; `src/config/workspace.ts`
- `src/app/(dashboard)/financeiro/inadimplencia/` and `api/financeiro/inadimplencia/route.ts` -- screen and CSV pattern
- `test/database/verify_receipt_conference_pg.py` -- runs in CI on the migrated database

## Tasks & Acceptance

**Execution:**
- [x] `supabase/migrations/20270208000000_platform_clinic_finance_management.sql` -- `clinic_expenses` (server-only, RLS) and jsonb functions for private receipts, yearly cash, month result, DMED totals
- [x] `src/lib/cpf.ts`, `src/lib/finance/{expenses,result,dmed}.ts` -- pure rules and CSV
- [x] `src/services/{ClinicExpenseService,FinanceResultService,DmedReportService}.ts`
- [x] `src/app/(dashboard)/financeiro/{despesas,resultado,dmed}/`, `src/app/api/financeiro/dmed/route.ts`, `src/components/financeiro/*`
- [x] CPF check in patient and guardian forms and actions
- [x] Menu, audit actions, route and menu tests
- [x] `test/expenses-result-dmed.test.ts` (matrix) and new checks in the database script (R4–R6, grants)
- [x] `docs/verticals/CLINIC_FINANCE_MANAGEMENT.md`, `docs/codex/CURRENT_TASK.md`

**Acceptance Criteria:**
- WHEN a month is chosen, the system shall show revenue of chargeable sessions, plan refusals, payouts, expenses by category and the result.
- WHEN a year is chosen, the system shall show money in and out per month and the credits still not conferred.
- IF a profile lacks `billing:confirm`, THEN the system shall refuse expense changes and the DMED report.

## Implementation Notes

- Found while wiring the menu: `BILLING_PATHS` in the dashboard layout lacked `/financeiro/inadimplencia` and `/financeiro/extrato` (from PR #147), so the finance role was redirected. The list now comes from the menu, with a filesystem test.
- Month result: the health plan value counts only for confirmed sessions (the batch rule), and payout warnings only for attended ones.
- DMED export punctuates CPF/CNPJ so a spreadsheet keeps leading zeros.
- `LeadFormModal.tsx` has one `set-state-in-effect` lint error that already exists on the baseline.

## Plan Change Log

## Review Triage Log

No independent review: the owner did not ask for a reviewer agent. Self-review by the implementing session, all fixed:

- medium: plan revenue counted charged late cancellations, which are never billed to the plan; payout warning could stay on for months with only no-shows.
- medium: a refund on a consultation without a patient record would have failed the whole DMED report.
- low: DMED export could lose a leading zero of an unpunctuated CPF.
- low: an authorization failure showed the server's English message on the expenses screen.

## Design Notes

- An expense is marked paid by hand with its date, as payouts are. The CRM stores no bank debits.
- A recurring expense creates one row per month sharing `series_id`; "delete this and the next" removes unpaid ones.
- DMED (IN RFB 2.074/2022): CPF and name of payer and beneficiary, amounts from individuals per calendar year. The payer is today's financial guardian (no history). Refunds are shown apart with the net; the accountant decides. A birth date replaces a missing CPF, and the CRM does not store it.

## Verification

**Commands:**
- `npx vitest run` -- expected: no failures beyond the known Windows ones
- `npx tsc --noEmit`, `npm run lint:design-system`, `npm run build`
- database scripts on a disposable postgres:16
