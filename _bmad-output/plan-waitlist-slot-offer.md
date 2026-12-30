---
title: 'Offer a cancelled slot to the waiting list (phase 1)'
type: feature
ticket: ''
created: '2026-12-30'
status: built
baseline_revision: '024d6dc3300b2f60ee8a853bc002080a4a31c4ec'
route: full
route_source: auto
risk: medium
review: 'self'
review_source: 'no reviewer agent was requested'
lenses_ran: []
review_loop_iteration: 0
context:
  - '_bmad-output/research-clinic-system-feature-benchmark/estudo-vaga-cancelada.md'
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** A freed time creates one task for the first person on the waiting list; if that person does not answer nothing happens, and cancellations by missing payment or by ending a fixed weekly time offer nothing.

**Approach:** A freed time becomes an open slot and an alert for the Recepção. The Recepção opens it, sees who fits (arrival order, structured days and periods, consent), picks up to 3 and taps "Oferecer". Each person receives a WhatsApp message with a "Quero este horário" button (reply SIM on the unofficial channel). The first to accept is booked; the others are told it was filled if they answer. Success: two people answer the same offer and exactly one appointment exists.

## Boundaries & Constraints

**Always:** the Recepção triggers every send (no automatic send); up to 3 people per offer; accepting books directly through `SchedulingService.book` (notice, rooms, prepayment, plan rules and double-booking protection stay as in any booking); a new patient keeps the 48 h notice; arrival order only; no send between 20:00 and 07:00 (alert center quiet hours); the slot is not reserved; only when the official agenda is the CRM one; organization filter in every query; new tables server-only; clinic vocabulary; migration additive.

**Never:** a message that names who cancelled, why, the service or the professional; sending without recorded consent; an automatic offer; offering to someone who left the list; creating a task for the first person (replaced by the alert).

## I/O & Edge-Case Matrix

| ID | Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----|----------|--------------|---------------------------|----------------|
| O1 | Time freed (cancel, reschedule, assistant, missing payment, fixed time ended) | future time, ≥1 entry fits | open slot saved once per professional and start; one alert for the Recepção | none fit: nothing; past or non-CRM agenda: nothing |
| O2 | Candidates | open slot | arrival order; ineligible rows carry a reason: no consent, outside days/periods, already offered, slot taken or inside notice | read failure: error shown, nothing sent |
| O3 | Send | 1–3 eligible people, outside quiet hours | one offer row each; button message inside 24 h, approved template with button outside, text with "responda SIM" on the unofficial channel | quiet hours or >3: refused; no conversation, no template: that person fails with the reason, others still go |
| O4 | Accept | button or "SIM", offer open, nothing else sent to the person after it | booked; person told; other open offers of the slot become filled; slot closed; alert closed; Recepção gets an info alert | booking refused: person told it is no longer available, stays on the list |
| O5 | Late answer | offer already filled or slot passed | person told it was filled; nothing booked | — |
| O6 | Consent and preference | joining the list | weekdays, periods and WhatsApp consent saved; consent date kept | invalid values refused |

</frozen-after-approval>

## Code Map

- `supabase/migrations/20261206000000_platform_waitlist.sql` -- existing table; erasure already deletes entries (`20270119000000`), so offers cascade
- `src/config/waitlist.ts`, `src/services/WaitlistService.ts` -- entry shape, add; extend
- `src/services/WaitlistOfferService.ts` -- `offerFreedTime`, replaced by slots, candidates, send, reply
- `src/config/alerts.ts`, `src/services/AlertService.ts` (`STILL_OPEN`) -- two kinds
- `src/services/WhatsAppService.ts` -- providers (button), `sendAutomated`, `store` (reply hook); `src/config/whatsapp.ts` -- reply id
- `src/services/SchedulingService.ts` -- `endSeries`, `releaseUnpaid`, `book`, `isNewPatient`, `search`; `src/config/scheduling.ts` -- `ReminderSettings`, `weeklyOf`, `inQuietHours` in `src/config/alert-center.ts`
- `src/app/(dashboard)/agenda/actions.ts`, `atendimento/scheduling-actions.ts` -- actions; `components/agenda/AgendaView.tsx`, `inbox/SchedulingSheet.tsx`, `settings/SchedulingSettings.tsx`
- `test/e2e/agenda-navigation/stub.jsx` -- every new action import needs a stub; run both browser checks locally before the PR

## Tasks & Acceptance

**Execution:**
- [x] migration `20270210000000_platform_waitlist_offers.sql` -- entry columns, `waitlist_open_slots`, `waitlist_offers`
- [x] `config/waitlist.ts`, `WaitlistService` -- preferences, consent, offer texts, acceptance words, eligibility helpers
- [x] `WaitlistOfferService` -- open slot + alert, candidates, send, reply; alert kinds and `STILL_OPEN`
- [x] `WhatsAppService`/`config/whatsapp.ts` -- reply id, button message, template button, reply hook; settings field for the offer template
- [x] `SchedulingService` -- offer after missing-payment release and after ending a fixed time
- [x] actions and UI -- join form (days, periods, consent), "Vagas abertas" panel and dialog, settings field
- [x] tests per matrix row; `test/database/verify_waitlist_offers_pg.py` on disposable postgres; workflow step
- [x] docs: `docs/verticals/PSYCHOLOGY_CLINIC.md`, `docs/codex/CURRENT_TASK.md`

**Acceptance Criteria:**
- WHEN a time is freed and someone on the list fits, the system shall open one slot and one alert, however many times the same time is reported.
- WHEN the Recepção sends an offer, the system shall send no more than 3 messages, none without consent, none between 20:00 and 07:00, none with a name, service or professional.
- WHEN two people accept the same slot, the system shall book one and tell the other it was filled.
- WHEN the agenda is not the CRM one, the system shall create no slot.

## Implementation Notes

- The unit tests mock the Supabase client with an in-memory fake; WhatsApp provider payloads are asserted on the body sent to `fetch`, never against Meta.
- `waitlist_offers` has no DELETE grant for the server: offers go only through the foreign keys (entry, slot), which the erasure already uses.
- The agenda browser harness needed two new forbidden stubs for the new actions (`test/e2e/agenda-navigation/stub.jsx`).

## Plan Change Log

- Provider tests moved to `test/waitlist-offers-whatsapp.test.ts` because the main test file mocks `WhatsAppService`.

## Review Triage Log

Self-review of the full diff (no reviewer agent was requested).

- Accepted limitation: someone whose offer was marked `filled` is not offered the same time again if it reopens (one offer per slot and person).
- Accepted limitation: a plain "sim" is read only for an offer under 24 h old with no later message from the team or the assistant; a tap on the button has no such limit.
- Not verified against real Meta or Evolution traffic: interactive reply button, template quick-reply button, inbound `button`/`button_reply` payloads.
- No defect found in the claim (`sent` to `accepted` by conditional update), the quiet hours, the 3-person cap or the message wording.

## Design Notes

An offer's reply is matched by the button payload `wl:<offer id>`; the text fallback ("sim", "quero") counts only while no other message was sent to the person after the offer, so a "sim" to another question is not read as acceptance. Eligibility reuses `SchedulingService.search` (free, notice, rooms) instead of a second rule.

## Verification

**Commands:**
- `npx tsc --noEmit`; `npx vitest run` (only the known Windows failures); `npm run build`; ESLint on changed files; `npm run lint:design-system`
- `python test/database/verify_waitlist_offers_pg.py` on disposable postgres 16
- `node test/e2e/run-agenda-navigation-component.mjs` and `node test/e2e/run-component-a11y.mjs` (local setup in memory note)

**Manual checks:** real Meta payloads (button reply, template with button) cannot be exercised until the number is approved.
