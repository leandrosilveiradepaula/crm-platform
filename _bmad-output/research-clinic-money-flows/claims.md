---
type: codebase
repository: .
commit: a5597d6a78b4caa72e9d81ad883ae27ce9004186
created: 2026-12-29T16:06
---

- (decision) Ask: evaluate the deployed financial part of the system, propose evolutions and new functions (BMAD)
- (decision) Plan approved by the owner: 9 questions in brief.md, Claude subagents, plus a web comparison with clinic management systems (option B)
- (claim) ref=[1] status=unverified kind=code — The Pix issuance and payout cron paths are missing from the public list, so a request without a session gets 401 before the handler. `src/lib/public-routes.ts:1-25 (PUBLIC_PATHS) @ a5597d6` `src/middleware.ts:23-27 (middleware) @ a5597d6`
- (claim) ref=[2] status=unverified kind=code — Dashboard links send day 31 for every month and both reports reject impossible dates. `src/components/financeiro/FinancialDashboardContent.tsx:41 (FinancialDashboardContent) @ a5597d6` `src/services/PaymentLedgerService.ts:23-27 (validDay) @ a5597d6`
- (claim) ref=[3] status=unverified kind=code — When no new candidate exists today, delivery returns before draining older pending rows. `src/services/MonthlyPixWhatsAppService.ts:106 (deliverForOrganization) @ a5597d6`
- (claim) ref=[4] status=unverified kind=code — No reminder to a patient after a charge due date exists anywhere; overdue Pix only shows as a dashboard count. `src/config/finance-dashboard.ts:56-60 (owedSummary) @ a5597d6`
- (claim) ref=[5] status=unverified kind=code — No field records how money arrived (cash, card, transfer); the ledger derives only credit, pix_charge, manual and refund. `supabase/migrations/20270121000000_platform_refund_installments.sql:75-104 (list_payment_ledger) @ a5597d6`
- (claim) ref=[6] status=unverified kind=code — Health plan settlements do not enter the payment ledger or its CSV. `supabase/migrations/20270121000000_platform_refund_installments.sql:75-104 (list_payment_ledger) @ a5597d6`
- (claim) ref=[7] status=unverified kind=code — No undo of a paid appointment or charge exists. `supabase/migrations/20270111000000_platform_plan_charges.sql:1083-1084 (decide_appointment_change) @ a5597d6`
- (claim) ref=[8] status=unverified kind=code — paid_at of a confirmed Pix charge is the confirmation time, not the bank date, including when confirmed from a bank statement credit. `supabase/migrations/20270115000000_platform_patient_credits.sql:425-512 (confirm_monthly_billing_pix_charge) @ a5597d6`
- (claim) ref=[9] status=unverified kind=code — Payout rows are never recalculated: one row per professional, month and coverage, duplicates ignored, so sessions priced or recorded after closing are not paid by any later run. `src/services/ProfessionalPayoutService.ts:228-291 (createPeriod) @ a5597d6`
- (claim) ref=[10] status=unverified kind=code — A received invoice goes to the oldest waiting payout row regardless of amount, so a zero row can absorb it. `src/services/ProfessionalPayoutService.ts:364-367 (receiveInvoice) @ a5597d6`
- (claim) ref=[11] status=unverified kind=code — Marking an appointment paid from the agenda writes no audit log entry, neither in the action, the service nor the database function. `src/app/(dashboard)/agenda/actions.ts:201-209 (markAppointmentPaid) @ a5597d6`
- (claim) ref=[12] status=unverified kind=code — Referrals never expire: any signature-confirmed referral satisfies the health plan rule. `src/services/PatientReferralService.ts:51-56 (hasConfirmed) @ a5597d6`
- (claim) ref=[13] status=unverified kind=code — Health plan authorization pendencies are advisory and do not block settlement or the receivable. `src/services/PlanReceivableService.ts:106 (report) @ a5597d6`
- (claim) ref=[14] status=unverified kind=code — No periodic unpaid statement by payment plan, no cash flow, no expenses other than payouts and refunds, and no fiscal document to the patient exist. `src/config/finance-dashboard.ts:56-60 (owedSummary) @ a5597d6`
- (claim) ref=[15] status=unverified kind=code — /api/sales/alerts and /api/sales/reconcile require only a session, with no permission or business-type check, so any non-finance non-therapist user of a clinic can call them. `src/app/api/sales/reconcile/route.ts:17 (POST) @ a5597d6`
- (claim) ref=[16] status=unverified kind=code — A send button for a Pix charge falls back to a wa.me draft, not a template, when there is no connection or Cloud API is outside 24h. `src/services/WhatsAppService.ts:788-842 (sendPixCharge) @ a5597d6`
- (claim by verifier) ref=[1] status=verified kind=code — confirmed at a5597d6 by an independent verifier
- (claim by verifier) ref=[2] status=verified kind=code — confirmed at a5597d6 by an independent verifier
- (claim by verifier) ref=[3] status=verified kind=code — confirmed at a5597d6 by an independent verifier
- (claim by verifier) ref=[4] status=verified kind=code — confirmed at a5597d6 by an independent verifier
- (claim by verifier) ref=[5] status=verified kind=code — confirmed at a5597d6 by an independent verifier
- (claim by verifier) ref=[6] status=verified kind=code — confirmed at a5597d6 by an independent verifier
- (claim by verifier) ref=[7] status=verified kind=code — confirmed at a5597d6 by an independent verifier
- (claim by verifier) ref=[8] status=verified kind=code — confirmed at a5597d6 by an independent verifier
- (claim by verifier) ref=[10] status=verified kind=code — confirmed at a5597d6 by an independent verifier
- (claim by verifier) ref=[11] status=verified kind=code — confirmed at a5597d6 by an independent verifier
- (claim by verifier) ref=[12] status=verified kind=code — confirmed at a5597d6 by an independent verifier
- (claim by verifier) ref=[13] status=verified kind=code — confirmed at a5597d6 by an independent verifier
- (claim by verifier) ref=[15] status=verified kind=code — confirmed at a5597d6 by an independent verifier
- (claim by verifier) ref=[16] status=verified kind=code — confirmed at a5597d6 by an independent verifier
- (claim by verifier) ref=[9] status=disputed kind=code — closed rows are never recalculated, but a missing professional/coverage row can still be created until the month turns
- (claim by verifier) ref=[14] status=disputed kind=code — Cobranças lists unpaid sessions by payment plan on demand and the cron issues one Pix per plan cycle; no statement document, clinic cash flow, expenses or patient fiscal document found
- (event) Run closed: 9 questions answered; 16 load-bearing claims checked (14 verified, 2 disputed and corrected); doc_standards review pass not run
