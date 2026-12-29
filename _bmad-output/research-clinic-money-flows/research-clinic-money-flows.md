---
title: 'Codebase research: clinic money flows'
type: codebase
ask: |-
  Evaluate the deployed financial part of the system and point out evolutions and new functions.
repository: '.'
commit: 'a5597d6a78b4caa72e9d81ad883ae27ce9004186'
branch: 'main'
status: complete
validation: 'normal'
claims: {verified: 14, disputed: 2}
created: '2026-12-29'
updated: '2026-12-29'
---

# Codebase research: clinic money flows

Sections condense the analyzer digests; the digests were not copied to `digests/`.

## Questions

1. (how) Session to charge, per plan. 2. (how) Delivery and non-payment. 3. (how) Money received and corrected. 4. (how) Health plans. 5. (how) Professional payout. 6. (how) What finance sees and exports. 7. (how) Permissions, audit, alerts, jobs. 8. (where) Money screens outside finance. 9. (how) Tests and CI. Full wording in `brief.md`.

## 1. Session to charge

- Booking creates no Pix charge; charges come from a daily cron `vercel.json:22-25 (crons) @ a5597d6` or from finance `src/app/(dashboard)/financeiro/saldos/actions.ts:62-73 (issueMonthlyPixCharge) @ a5597d6`.
- Plan kinds are booking, after session and periodic `supabase/migrations/20270113000000_platform_billing_followups.sql:2-131 (plan_charge_items) @ a5597d6`.
- An unmarked past session holds the whole charge for periodic and after-session all-open plans `supabase/migrations/20270113000000_platform_billing_followups.sql:91-105 (plan_charge_items) @ a5597d6`.
- A charged cancellation is one with notice under the free window, not cancelled by the clinic `supabase/migrations/20270108000000_platform_charge_rule.sql:71-75 (change_charge_due) @ a5597d6`.
- Resolving a charge review only stamps who and when; no charge changes `supabase/migrations/20270111000000_platform_plan_charges.sql:839-842 (resolve_billing_charge_review) @ a5597d6`.
- No waiver of a chargeable no-show was found (search for `waive` in migrations and services at a5597d6).

## 2. Delivery and non-payment

- The advance hold sends the clinic's free-text payment instructions, not a generated Pix `src/services/PaymentService.ts:149 (afterBooking) @ a5597d6`.
- An unpaid advance is cancelled by the daily cron with a call task; no message is sent `src/services/SchedulingService.ts:1195-1213 (releaseUnpaid) @ a5597d6`.
- The issuance cron only issues; sending is a separate opt-in step `src/services/MonthlyPixWhatsAppService.ts:43-58 (MonthlyPixWhatsAppService) @ a5597d6`.
- When no new candidate exists today, delivery returns before draining older pending rows `src/services/MonthlyPixWhatsAppService.ts:106 (deliverForOrganization) @ a5597d6`.
- With no connection, or Cloud API outside 24h, the send button returns a `wa.me` draft instead of using a template `src/services/WhatsAppService.ts:788-842 (sendPixCharge) @ a5597d6`.
- No reminder after a due date exists. Overdue Pix only shows as a dashboard count `src/config/finance-dashboard.ts:56-60 (owedSummary) @ a5597d6`; alert rule triggers have no overdue kind `src/config/alert-rules.ts:31-57 (ALERT_RULE_TRIGGERS) @ a5597d6`.

## 3. Money received and corrected

- No field records how money arrived (cash, card, transfer); the ledger derives only credit, pix_charge, manual and refund `supabase/migrations/20270121000000_platform_refund_installments.sql:75-104 (list_payment_ledger) @ a5597d6`.
- `paid_at` of a Pix charge is the confirmation time, not the bank date `supabase/migrations/20270115000000_platform_patient_credits.sql:425-512 (confirm_monthly_billing_pix_charge) @ a5597d6`.
- A partial payment can only be recorded from a bank statement credit `supabase/migrations/20270117000000_platform_partial_pix_payments.sql:162-202 (record_partial_pix_from_ofx) @ a5597d6`.
- No undo of a paid appointment or charge was found; cancellation keeps `paid` `supabase/migrations/20270111000000_platform_plan_charges.sql:1083-1084 (decide_appointment_change) @ a5597d6`.
- Bank statement matches are immutable `supabase/migrations/20270117000000_platform_partial_pix_payments.sql:79-86 (guard_pix_bank_statement_credit_match) @ a5597d6`.
- The AI reading of a receipt is a suggestion and confirms nothing `src/services/PixReceiptService.ts:213-238 (extract) @ a5597d6`.

## 4. Health plans

- Receivables are computed on read from attended sessions and chargeable no-shows; there is no receivable table `src/services/PlanReceivableService.ts:35-40 (report) @ a5597d6`.
- Authorization pendencies are advisory: neither the report nor settlement checks them, only a missing token is flagged `src/services/PlanReceivableService.ts:106 (report) @ a5597d6`.
- Referrals never expire in the rules; any signature-confirmed one satisfies them `src/services/PatientReferralService.ts:51-56 (hasConfirmed) @ a5597d6`.
- The only session count is per calendar month per patient, across services `src/services/AppointmentPlanService.ts:31-50 (sessionNumber) @ a5597d6`.
- One outcome per appointment, paid or denied; no appeal or resubmitted state; undo deletes it `supabase/migrations/20270125000000_platform_plan_settlements.sql:50-62 (record_plan_settlement) @ a5597d6`.
- No TISS, XML, batch or operator invoice was found.

## 5. Professional payout

- Base is the previous month's attended sessions at the latest price; unpriced sessions add nothing `src/services/ProfessionalPayoutService.ts:228-269 (createPeriod) @ a5597d6`.
- One row per professional, month and coverage; insert ignores duplicates, so an existing row is never recalculated (a missing row can still be created until the month turns) `src/services/ProfessionalPayoutService.ts:289-291 (createPeriod) @ a5597d6`.
- No session ids are stored with a payout `supabase/migrations/20270127000000_platform_professional_payouts.sql:9-38 (professional_payouts) @ a5597d6`.
- No reopen, recalculate, manual adjustment or invoice rejection was found.
- A received invoice goes to the oldest waiting row regardless of amount, so a zero row can absorb it `src/services/ProfessionalPayoutService.ts:364-367 (receiveInvoice) @ a5597d6`.
- The professional gets a WhatsApp total only, with no session list `src/config/professional-payouts.ts:140-150 (payoutAlertText) @ a5597d6`.

## 6. What finance sees

- Dashboard links send day 31 for every month; both reports reject impossible dates `src/components/financeiro/FinancialDashboardContent.tsx:41 (FinancialDashboardContent) @ a5597d6` `src/services/PaymentLedgerService.ts:23-27 (validDay) @ a5597d6`.
- The all-patient debt list is Cobranças, with no age buckets, filter or export `src/components/financeiro/MonthlyBalanceContent.tsx:95-146 (MonthlyBalanceContent) @ a5597d6`.
- Health plan receipts do not enter the ledger or its CSV `supabase/migrations/20270121000000_platform_refund_installments.sql:75-104 (list_payment_ledger) @ a5597d6`.
- "Received from plans" is by session month, not receipt date `src/services/PlanReceivableService.ts:35-37 (report) @ a5597d6`.
- Partial payments are read only by the patient data export `src/services/PatientRecordService.ts:74 (exportFinancial) @ a5597d6`.
- Cobranças lists unpaid sessions by payment plan on demand. Not found: a statement document, a clinic cash flow or forecast, expenses other than payouts and refunds, a fiscal document to the patient.

## 7. Permissions, audit, alerts, jobs

- `billing:confirm` is admin and finance; `billing:view` also manager `src/lib/permission-matrix.ts:17-37 (ROLE_PERMISSIONS) @ a5597d6`.
- The Pix issuance and payout cron paths are missing from the public list `src/lib/public-routes.ts:1-25 (PUBLIC_PATHS) @ a5597d6`, so a request without a session gets 401 before the handler `src/middleware.ts:23-27 (middleware) @ a5597d6`.
- Money actions under the finance pages are audited, most before acting `src/lib/financial-audit.ts:21-34 (requireFinancialAudit) @ a5597d6`.
- Marking an appointment paid from the agenda has no audit call `src/app/(dashboard)/agenda/actions.ts:201-209 (markAppointmentPaid) @ a5597d6`.
- No alert exists for a failed job; sends stuck in `sending` become `needs_review` without an alert `src/services/MonthlyPixWhatsAppService.ts:86-96 (deliverForOrganization) @ a5597d6`.
- A failed first payout alert is not retried `src/services/ProfessionalPayoutService.ts:301 (alertPending) @ a5597d6`.

## 8. Money screens outside finance

- In the care layout, contracts, sales, price lists, proposals, goals, reports, products and pipeline redirect to `/hoje` `src/config/workspace.ts:367-375 (CARE_TURNED_AWAY_PATHS) @ a5597d6`.
- Their APIs are not closed by the care layout; `/api/sales/alerts` and `/api/sales/reconcile` require only a session `src/app/api/sales/reconcile/route.ts:17 (POST) @ a5597d6`.

## 9. Tests and CI

- `npm test` runs on PRs and pushes to main `.github/workflows/crm-validation.yml:33-34 (validate) @ a5597d6`.
- The PostgreSQL 16 workflow runs only on PRs touching migrations or database tests `.github/workflows/crm-pix-ofx-postgres.yml:2-9 (on) @ a5597d6`.
- Manual-only harnesses hold the execution of several money functions, among them `mark_appointment_paid` and balance confirmation `test/fixtures/charge-rule/replay.py:1 (module) @ a5597d6`.
- The browser journeys that reach finance routes are manual or gated `.github/workflows/crm-b4-local-authenticated.yml:5-6 (on) @ a5597d6`.

## Prior documents

`research-financial-module` (commit 1f3f6a6, 2026-12-24). Followed up because audit, dashboard, payout dates, glosa and alerts changed since.
