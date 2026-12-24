# Brief (codebase)
Commit: 1f3f6a6ac9742072907b3c12ee5120796313af62 (short 1f3f6a6), branch main. File budget 15 per question. Validation: normal.
Excluded paths: _bmad/, _bmad-output/, docs/codex/, docs/ (plans).
Questions (all "how does X work"):
1. How is a charge created and changed per patient payment plan/policy (src/config/payment*.ts, PaymentService, PaymentPolicyService, monthly billing)?
2. How are Pix charges (TxID) generated and reconciled against bank statements (OFX): pix.ts, ofx-statement, pix-ofx-match, PixReconciliationService, PixBankStatementService, receipts?
3. How are partial payments, refunds/installments, patient credit and the payment ledger recorded (migrations 20270116-22, PaymentLedgerService, RefundReceiptService)?
4. How are health-plan (convenio) charges, rules and receivables handled, and what exists for plan remittance files (malote)?
5. How do professional payouts and the unpaid statement by policy work?
6. Who may view or change each financial screen/action (requirePermission, billing:view/confirm, service_role, RLS, audit trail, erasure/LGPD of financial data)?
7. How is the financial area tested (unit, DB scripts, CI, e2e)?
