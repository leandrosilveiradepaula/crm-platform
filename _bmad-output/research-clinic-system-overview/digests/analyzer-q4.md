# Analyzer Q4 — charge and settlement (@ 63b259f, 11 of 15 files)
- Pix charge: issuePixCharge calls RPC quote_plan_credit then create_plan_pix_with_credit (db re-verifies under lock) (src/services/MonthlyBillingPreviewService.ts:471-488) — load-bearing; static Pix with TxID = UUID without dashes cut to 25 (:358-366); EMV payload + CRC16 (src/config/pix.ts:21-41); TxID must match ^[A-Za-z0-9]{1,25}$, amount >=1 cent, key <=77 bytes.
- OFX import: server-side parse, UTF-8/Windows-1252, file hash for duplicates, bytes and debits not stored (PixBankStatementService.ts:229-275).
- Matching is only a suggestion: txid substring in bank reference (+ amount-only fallback for credit types); one unpaid candidate; a person confirms (src/lib/finance/pix-ofx-match.ts:3-114) — load-bearing.
- Full settlement: RPC confirm_monthly_billing_pix_charge_from_ofx under advisory lock: active actor, block/review reasons, open/replaced charge, credit == amount − partial total (supabase/migrations/20270117000000_platform_partial_pix_payments.sql:102-159) — load-bearing.
- Partial: record_partial_pix_from_ofx inserts monthly_billing_charge_partials, does not settle; last payment falls back to confirm (PixBankStatementService.ts:290-297; migration :162-202).
- Refund: recordAppointmentRefund requires billing:confirm, stores receipt, RPC record_refund_installment, audit refund.record (src/app/(dashboard)/financeiro/revisao/actions.ts:36-69; migration 20270121000000_platform_refund_installments.sql:33-56).
- Audit: recordFinancialAudit writes audit_logs 'finance.<action>', ids only (no names/amounts), after success; failure only console.error (src/lib/financial-audit.ts:17-34) — load-bearing: the financial audit is best-effort, unlike the clinical audit which fails closed.
- No confirm path settles on TxID alone; all go through billing:confirm.
- Not read: payment.ts, PixReceiptService, ledger RPC, automatic issuance bodies, some SQL.
