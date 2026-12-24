---
type: codebase
commit: 1f3f6a6
status: complete-lite
note: Built from 3 analyzer digests. Verifier pass and anchors check were not run (normal level shortcut); citations are the analyzers' own.
---
# Financial module @ 1f3f6a6

## Exists
- Plans (booking/after_session/periodic) decide charges in the database: payment-plan.ts:7-22; MonthlyBillingPreviewService.ts:10-14. Automatic Pix by cron, 50 groups/run: MonthlyBillingPreviewService.ts:491-579.
- Static Pix with TxID, no bank API, CRM moves no money: pix.ts:21-41. OFX import is advisory; a person confirms; DB re-checks under lock: pix-ofx-match.ts:3-6; 20270117...sql:102-158.
- Partial Pix, refund installments with receipt, credit, ledger/CSV: 20270117, 20270121, 20270118; PaymentLedgerService.ts:71-99.
- Convenio rules, receivable status, manual paid/denied (glosa): health-plan-rules.ts:65-88; PlanReceivableService.ts:112-125.
- Payouts monthly with WhatsApp alert, invoice receipt, mark paid: ProfessionalPayoutService.ts:87-256.

## Gaps and risks
1. No malote/remittance import, no glosa appeal (searched src/supabase/test).
2. Financial confirmations do not write audit_logs; savePayoutSettings and resendPayoutAlert record no actor: repasses/actions.ts:14,25; only row columns (paid_by) exist.
3. LGPD (checked after the digest): the Pix request snapshots hold the clinic's recipient and service/professional names, not patient data; the patient name is already cleared on erasure (20270119...sql:73-75). Not a gap.
4. Tests missing for: ProfessionalPayoutService, PixReceiptService, comprovantes/repasses actions, both cron routes (CRON_SECRET), config/pix.ts, api/financeiro routes; no test runs requirePermission against the real matrix; grants test covers only pix_bank_* tables; test/fixtures/charge-rule and billing-review not wired to CI.
5. Partial payments block the monthly balance (manual review) and appear in the ledger only after settlement: monthly-billing.ts:151.
6. Payout base counts plan sessions at clinic price regardless of plan payment/denial: ProfessionalPayoutService.ts:122-168.
7. Plan password stored in plain text by owner decision (20270126); reveal is audited: health-plan-actions.ts:49-62.
8. revisao/page.tsx has no requirePermission (its actions do).
9. health-plan tables grant service_role DELETE; other financial tables do not.
