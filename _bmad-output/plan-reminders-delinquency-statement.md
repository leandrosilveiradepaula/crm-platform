---
title: 'Due-date reminders, delinquency panel and patient statement'
type: feature
ticket: ''
created: '2026-12-30'
status: built
baseline_revision: 'cb866f58dd4dffe77033f87a4b994ad5f082d1a0'
route: full
route_source: auto
risk: high
review: quick
review_source: pinned
lenses_ran: []
review_loop_iteration: 0
context: []
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** Nothing reminds a patient before or after a Pix is due, the debt list has no age, filter or export, and there is no statement to hand to the patient.

**Approach:** Opt-in WhatsApp reminders for Pix charges already sent, a delinquency screen with CSV, and a per-patient statement (screen, PDF, WhatsApp text) that follows the patient's plan due dates. Success: a synthetic overdue charge appears in the panel with its days late, in the statement, and gets exactly one reminder.

The owner asked for the three in one block, in one PR (2026-12-30).

## Boundaries & Constraints

**Always:** Pix only; only a bank statement settles. Every payment plan is treated the same. Reminders are off until turned on. Recipient and consent follow the existing billing rule (enabled guardian only, else the patient; recorded authorization for the current number). Every query filters by organization. Clinic vocabulary (paciente, Recepção, Terapeuta). WhatsApp statement text carries no service or professional name.

**Never:** no bank API, card or boleto; no dunning for a patient with a proof awaiting the statement, a partially paid charge, or an unconfirmed statement credit of the same value; no PDF attachment sending; no automatic statement sending; no change to how charges are issued or settled.

## I/O & Edge-Case Matrix

| ID | Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----|----------|--------------|---------------------------|----------------|
| R1 | Before due | charge sent on an earlier day, today within `daysBefore` of `due_on` | one "vence em" message | claim prevents a second |
| R2 | After due | `every`×k days late, k ≤ `times`, statement covers creation through `due_on` | one "venceu em" message, highest k only | — |
| R3 | Statement behind | late, no statement covering `due_on` | held, nothing sent | retried next run |
| R4 | Never sent | charge `not_queued`/`suppressed`/`needs_review` | no reminder | — |
| R5 | No consent / no phone / no connection / outside window without template | — | row `skipped` with reason | sends once fixed |
| R6 | Provider error after attempt | — | row `failed`, never retried | panel shows it, job alert |
| R7 | Several charges | one patient, two due | at most one message per patient per day | — |
| D1 | Overdue | open charge past due, or unpaid session past due with no Pix | row with balance, oldest due, days late | unpriced sessions counted apart |
| S1 | Statement | patient with plan | open sessions with due date, balance, open Pix codes, payments of 3/6/12 months | send blocked when patient is in review or preview incomplete |

</frozen-after-approval>

## Code Map

- `src/services/MonthlyBillingPreviewService.ts` `preview()` -- patients, items (dueOn), open charges with amount net of credit and QR. Reuse; do not change.
- `monthly_billing_charge_partials` -- open balance = `amount_cents` − partials.
- `src/services/PaymentLedgerService.ts` `report()`, `csvCell` -- paid history per patient; export `csvCell`.
- `src/services/PixProofService.ts` `awaiting()` -- proofs waiting.
- `pix_bank_statement_imports` (`statement_start_on/end_on`, end day partial), `pix_bank_accounts.is_active`, `pix_bank_statement_credits` -- coverage and unconfirmed credits.
- `src/services/WhatsAppService.ts` `sendAutomaticMonthlyPixCharge` -- recipient/consent/conversation/template pattern; `sendTeamReply` window rule.
- `src/config/payment.ts`, `src/components/settings/PaymentSettings.tsx` -- settings.
- `src/app/api/cron/appointment-reminders/route.ts` -- daily 09:00 BRT run (not the 06:00 Pix cron).
- `src/services/AlertService.ts` `BILLING_JOBS`; `src/config/workspace.ts` finance menu (3 lists); `test/menu-access-agreement.test.ts`.
- `src/components/leads/PatientRecordPanel.tsx`, `src/components/financeiro/MonthlyBalanceContent.tsx` -- links to the statement.

## Tasks & Acceptance

**Execution:**
- [x] `supabase/migrations/20270207000000_platform_payment_reminders.sql` -- `billing_charge_reminders`, RLS, service_role select/insert/update.
- [x] `src/config/payment.ts`, `PaymentSettings.tsx` -- `monthlyBilling.reminders`.
- [x] `src/lib/finance/reminders.ts`, `receivables.ts` -- pure rules: schedule, coverage, delinquency, statement.
- [x] `src/services/PatientReceivableService.ts`, `PaymentReminderService.ts`, `WhatsAppService.sendBillingMessage` -- reads, claim and send.
- [x] cron route, `AlertService` -- run and report.
- [x] `/financeiro/inadimplencia` page, CSV route, menu.
- [x] `/financeiro/extrato` page, PDF route, send action, links.
- [x] tests, `verify_receipt_conference_pg.py`, docs (BILLING_REVIEW, CURRENT_TASK).

**Acceptance Criteria:**
- WHEN reminders are off, the system shall send none.
- WHEN a profile lacks `billing:view`, the system shall refuse panel, CSV, statement and PDF; WHEN it lacks `billing:confirm`, the system shall refuse sending.
- WHEN the statement or CSV is exported or sent, the system shall write a financial audit record without names or amounts.

## Implementation Notes

- Implemented directly (no subagent: not requested by the owner).
- Extra pure modules `lib/finance/statement.ts` and `delinquency-csv.ts`.
- DB replay and the three database scripts pass on disposable postgres:16.
- vitest: the 6 tests and 3 suites that fail are the ones already failing on `main` on Windows.

## Plan Change Log

## Review Triage Log

Self-review by the implementer (no independent reviewer: the owner did not ask for agents). All patched.

- medium: a charge issued after its due date passed the statement check with no statement at all -- coverage now runs from the earlier to the later of the two days (test added).
- medium: the same charge could be reminded on the day it was sent -- no reminder of either kind on the sending day (test added).
- medium: an hourly run with nothing to send closed the failure alert -- reported only when something was sent or failed (test added).
- medium: the PDF renderer added a hyphen inside the copy-and-paste code -- wraps without one (checked by rendering).
- low: reminder history read with up to 500 ids in one request -- read in blocks.
- low: statement had no manual link when the guardian's number belongs to a sibling's conversation -- link offered.

## Design Notes

After-due reminders wait for statement coverage so a patient who already paid is not dunned; the panel shows the statement date. Uncharged sessions of periodic "all open" plans roll to the current cycle's due date, so lateness is counted from the Pix when one exists and the panel also shows the oldest session.

## Verification

**Commands:**
- `npx vitest run` -- only the failures already present on `main` on Windows.
- `npx tsc --noEmit`, `npm run lint:design-system`, `npm run build` -- clean.
- `python test/database/verify_receipt_conference_pg.py` on a disposable postgres:16 -- pass.
