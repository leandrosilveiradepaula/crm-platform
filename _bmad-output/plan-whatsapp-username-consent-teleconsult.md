---
title: 'WhatsApp usernames, minor authorization, teleconsultation link and message count'
type: feature
ticket: ''
created: '2026-12-30'
status: built
baseline_revision: 'e1e313f'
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

**Problem:** A WhatsApp user who hides the phone number is silently dropped; dictated-note transcription sends patient names to OpenAI; there is nowhere to record the written authorization to treat a minor; online appointments have no call link; nobody can see how many WhatsApp messages were sent or charged.

**Approach:** Accept phone-less contacts by their business-scoped user ID and ask for the number; stop sending names; keep a birth date and guardian authorization per patient with warnings; a video room link per professional sent in the reminder or on demand; a monthly message count. Success: a phone-less webhook payload becomes a conversation the team can answer, and a minor without authorization is flagged before the session.

## Boundaries & Constraints

**Always:** organization isolation in every query; new tables server-only (RLS, no browser grants); patient files in a private bucket with short signed URLs, audited; minor without authorization warns, never blocks; the monthly plan limit stays optional per plan; clinic vocabulary; works before the migration is applied (no new column in shared conversation selects).

**Never:** implement the waitlist offer of cancelled slots (study only); delete or merge lead records automatically; create video rooms through a provider API; send patient names as transcription hints; paid plans.

## I/O & Edge-Case Matrix

| ID | Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----|----------|--------------|---------------------------|----------------|
| W1 | Username contact | no `from`, has `from_user_id` | message stored; conversation keyed by the ID; reply sent with `recipient` | no ID and no phone: ignored as before |
| W2 | Same person, later without phone | ID already on a phone conversation | joins that conversation | — |
| W3 | Phone shared by button | `contacts`, origin `contact_request` | conversation takes the phone; lead gets it; existing patient with it: conversation relinks, system line | origin `other`: just a shared contact |
| W4 | Template or Pix to ID-only contact | outside window / billing | template by `recipient`; billing keeps requiring a phone | Evolution line: clear failure |
| M1 | Minor | age < 18 on session date, no authorization | warning on agenda, Minha agenda, booking | turns 18: no warning |
| M2 | Authorization | guardian name and signing date, optional file (JPG/PNG/PDF ≤ 4 MB) | recorded with who/when | future date, bad file refused |
| M3 | LGPD erasure | patient never attended / attended | record and file deleted / kept with the clinical record | failure stops erasure |
| T1 | Reminder, online, link set | inside 24 h | text has the link | — |
| T2 | Same, outside 24 h | online template configured / not | 4-value template / usual template plus system line "link not sent" | — |
| C1 | Status with `pricing` | delivered twice | counted once per message | table missing: ignored |

</frozen-after-approval>

## Code Map

- `src/config/whatsapp.ts` -- webhook parser (drops phone-less messages), reminder types
- `src/services/WhatsAppService.ts` -- Cloud provider (`to`), receive, leadFor, sendAutomated, applyStatus
- `src/app/api/webhooks/whatsapp/route.ts` -- statuses, inbound, deferred work
- `src/services/TranscriptionService.ts`, `SessionNoteService.ts:188` -- name hints
- `src/services/PatientReferralService.ts` -- upload, signed URL, erasure pattern
- `src/app/(dashboard)/leads/actions.ts` -- export and erasure
- `src/components/leads/LeadDrawer.tsx`, `agenda/AgendaView.tsx`, `agenda/MyAgendaView.tsx`, `inbox/SchedulingSheet.tsx`
- `src/config/scheduling.ts`, `SchedulingService.sendReminders`, `components/settings/SchedulingSettings.tsx`
- `src/app/(dashboard)/atendimento/estatisticas/page.tsx` -- counter screen candidate

## Tasks & Acceptance

**Execution:**
- [x] `supabase/migrations/20270209000000_platform_whatsapp_identity_consent.sql` -- `wa_user_id`, `whatsapp_message_charges`, `patient_minor_records`, private bucket
- [x] `src/config/whatsapp.ts`, `WhatsAppService.ts`, webhook route -- W1–W4, request the phone once
- [x] `TranscriptionService.ts`, `SessionNoteService.ts` -- remove hints
- [x] new `PatientMinorService`, `config/patient-minor.ts`, `MinorAuthorization.tsx`, actions, export/erasure -- M1–M3
- [x] scheduling config, settings UI, reminders, agenda send button, therapist "open room" -- T1–T2
- [x] new usage service and card -- C1, sent/received/charged by month
- [x] tests per matrix row; `test/database/verify_identity_consent_pg.py` on disposable postgres
- [x] `docs/verticals`, `docs/codex/CURRENT_TASK.md`

**Acceptance Criteria:**
- WHEN a phone-less message arrives, the system shall ask once for the phone number with the contact-request button.
- WHEN a dictated note is transcribed, the system shall send no patient or contact name in the request.
- WHEN an online appointment has a professional link, the team shall be able to send it from the appointment and the professional to open it.

## Implementation Notes

- Done inline by one session (no sub-agent). Health plan monthly limit was already optional per plan: no change.
- Migration is `20270209000000_platform_whatsapp_identity_consent.sql`; not applied to the hosted project.
- Identity helpers in `WhatsAppService` sit after `leadFor` because existing tests read the source order.
- Checks on 2026-12-30: `tsc` clean; vitest 1664 passed, 6 failed (9 failed files), all pre-existing on Windows; build, design-system lint and ESLint pass (3 old warnings); database script passes on a disposable postgres 16; hosted project read-only query confirms the single foreign key used by the embedded join of the message count.
- Not exercised: real Meta payloads (business-scoped IDs, contact request, templates to an ID), browser screens.
- The waitlist study is `_bmad-output/research-clinic-system-feature-benchmark/estudo-vaga-cancelada.md`.

## Plan Change Log

- The counter lives in Relatórios → Conversas (`atendimento/estatisticas`).
- Task list above was carried out as written; docs went to `docs/verticals/PSYCHOLOGY_CLINIC.md`, `SESSION_NOTES.md` and `CLINIC_FINANCE_MANAGEMENT.md`.

## Review Triage Log

- Self-review of the diff, no reviewer agent. Professional room links are returned only by authenticated actions and pages.
- medium, patch: `whatsapp_message_charges` kept Meta's message ID, which can embed the patient's number, in a table the erasure never clears. The column is now `message_hash` (SHA-256). All checks were run again with the same results, including the four database scripts.
- Deferred to `_bmad-output/deferred-work.md`: DMED CSV without birth date; no waitlist task on non-payment release or series end.

## Design Notes

An ID has the shape `US.13491208655302741918`, never confused with digits: the Cloud provider picks `recipient` or `to` from the value, so callers do not change. A known ID fills the phone before any routing (professional audio, team member), so those keep working when WhatsApp omits it.

Birth date lives in the new table, not in `leads`: erasure and permissions stay in one place.

## Verification

**Commands:**
- `npx tsc --noEmit` -- clean
- `npx vitest run` -- only the known pre-existing Windows failures
- `npm run build`, `npm run lint:design-system`, ESLint on changed files
- `python test/database/verify_identity_consent_pg.py` -- all checks pass

**Manual checks:** real Meta payloads cannot be exercised until the number is approved; state it.
