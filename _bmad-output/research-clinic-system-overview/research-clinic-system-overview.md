---
type: codebase
status: complete-partial
commit: 63b259f5fcb5f29a76a82477cf5b223e3767ccfb
---
# Clinic system overview (facts at 63b259f)

Eight questions answered by read-only analyzers (digests/analyzer-q1..q8.md). Each digest holds the citations. Coverage is a sample: 2–14 files per question, not the whole code. Verifier subagents and the `anchors` check were not run; four load-bearing claims were re-checked by hand by the coordinator (see below).

Re-checked by the coordinator at the working tree equal to the commit:
- erase_patient_data does not mention patient_financial_guardians (0 hits in supabase/migrations/20270119000000_platform_patient_erasure.sql).
- recordFinancialAudit only logs to console on failure (src/lib/financial-audit.ts:30,32).
- SessionNoteService.eraseForLead has no caller in src.
- finance role has only billing:view and billing:confirm (src/lib/permission-matrix.ts:37).

## Open questions
- Per-query organization filters in services; PermissionGate; UI of Convênios and Repasses; required checks in GitHub settings.
