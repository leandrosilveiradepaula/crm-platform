---
title: 'Receipt conference: bank statement for private payments, sent batch for health plans'
type: feature
ticket: ''
created: '2026-12-29'
status: done
baseline_revision: '264db9ddd163a38c8e2c509cd7cded4ff14e4d78'
route: full
route_source: auto
risk: high
review: quick
review_source: inline
lenses_ran: []
review_loop_iteration: 0
context: ['docs/verticals/CLINIC_PIX_OFX.md']
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** A private payment can be marked as received without any bank evidence, a WhatsApp proof has no link to the statement, and health plan payments are typed session by session with nothing to check them against.

**Approach:** Only an imported bank statement credit settles a private payment; a proof is a "waiting for the statement" signal; health plan sessions are settled against a recorded sent batch. Success: there is no screen or server action that marks a private payment paid without a credit, and no plan session is settled outside a batch.

## Boundaries & Constraints

**Always:** owner decisions of 2026-12-29: Pix only; only the statement confirms a private payment, no exception; a proof never settles. Money rules stay enforced in the database, tenant-scoped, server-only, audited. Patient credit settlement stays (not new money). Migration is additive or reversible; no data deleted.

**Never:** bank API; cash or card; operator-specific batch files (no samples yet); resending denied sessions; exporting the plan password; capturing every captionless file as a proof (referrals must not reach Finance).

## I/O & Edge-Case Matrix

| ID | Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----|----------|--------------|---------------------------|----------------|
| R1 | Settle private | open charge + equal credit | charge and sessions paid | no other path exists |
| R2 | Proof | proof received, no credit | stays unpaid, shown as waiting for statement | — |
| R3 | Proof not found | imported statement covers the proof date, no credit of that value | Finance alert, closes when paid | unknown value: no alert |
| R4 | Early Pix | credit up to 30 days before the charge | settles only with acknowledgment | older: refused |
| R5 | Wrong match | credit linked by mistake | unlink with reason; charge reopens | refused when refunds, credits, reviews, bank request or replaced code are involved |
| R6 | First visit hold | advance payment pending, proof received | not released | Finance can issue a Pix for it |
| R7 | Plan batch | priced sessions of one plan | batch with date and protocol, CSV | session already in a batch: refused |
| R8 | Plan return | batch item | paid or denied; sent x paid x denied totals | settle outside a batch: refused |

</frozen-after-approval>

## Code Map

- `supabase/migrations/20270102000000_*`, `..117000000_*` -- OFX match, guard trigger, partials
- `supabase/migrations/20270111000000_platform_plan_charges.sql` -- `plan_charge_items`, charge triggers
- `supabase/migrations/20270118000000_*`, `..125000000_*` -- ledger, plan settlements
- `src/services/{PaymentService,MonthlyBillingPreviewService,PixBankStatementService,PixReceiptService,PlanReceivableService,PaymentLedgerService,AlertService,SchedulingService,WhatsAppService}.ts`
- `src/lib/finance/pix-ofx-match.ts`; `src/components/financeiro/*`; `agenda/AgendaView.tsx`; `inbox/{SchedulingSheet,ServiceInbox}.tsx`

## Tasks & Acceptance

**Execution:**
- [ ] `supabase/migrations/20270205000000_platform_receipt_conference.sql` -- revoke manual settlement; held first visits chargeable; early credit; unlink; proof without charge
- [ ] `supabase/migrations/20270206000000_platform_health_plan_batches.sql` -- batches, settle only in a batch, ledger rows
- [ ] services, actions and screens -- remove manual settlement; proof states, save button, alert; early credit and unlink; batch screens and CSV
- [ ] `test/` and `test/database/verify_receipt_conference_pg.py` -- matrix R1-R8
- [ ] `docs/` -- update Pix/OFX, plan billing and CURRENT_TASK

**Acceptance Criteria:**
- R1: WHEN any role opens agenda, conversation, charges, review or reconciliation, the system shall offer no button that marks a payment received without a statement credit
- R6: WHEN an unpaid first-visit hold passes its deadline and a proof exists, the system shall keep the appointment
- R8: WHEN a plan session is paid through a batch, the system shall list the amount in Recebimentos and its CSV

## Implementation Notes

## Plan Change Log

## Review Triage Log

Reviewed inline by the implementing session (no independent reviewer agent; none was requested).

| Finding | Verdict | Route |
|---|---|---|
| Unlinking an advance payment with an expired deadline would let the next job cancel the appointment at once | high | patch: 24 h new deadline, database check added |
| `saveMessageAsPixReceipt` lived under Financeiro, whose actions must all require billing permissions | medium | patch: moved to patient actions |
| Receipt alert rule read the 200 oldest receipts, which paid or expired ones could fill | low | patch: limited to the waiting window |
| Hard-deleting a lead removes uncharged proof rows but leaves their files (same as referral files today) | low | defer |

## Design Notes

`confirm_monthly_billing_pix_charge` stays executable because the OFX functions run as invoker and call it. Unlinking is limited to clean cases; anything with later consequences goes to manual review instead of automatic reversal.

## Verification

**Commands:**
- `npx vitest run` -- expected: only the 6 pre-existing Windows failures
- `npx tsc --noEmit`, `npx eslint`, `npm run lint:design-system`, `npm run build` -- expected: clean
- database scripts on a disposable postgres:16 container -- expected: pass
