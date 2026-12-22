---
title: 'Make clinical agent and agenda states explicit'
type: feature
ticket: ''
created: '2026-12-20'
status: built
baseline_revision: 'ce2065dee9775aa30a6143d108917c93ae047c46'
route: full
route_source: auto
risk: medium
review: quick
review_source: pinned
lenses_ran: [quick]
review_loop_iteration: 0
context:
  - docs/ux/PLANO_CORRECAO_PRIORIZADO_CRM_CLINICO.md
  - docs/verticals/PSYCHOLOGY_CLINIC.md
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** The clinical assistant overview presents a connected WhatsApp channel as proof that the assistant is serving, even while readiness items are incomplete. Agenda summaries and filter counts refer to different date and filter scopes, which makes the figures look contradictory.

**Approach:** Present confirmed channel configuration and assistant readiness as separate states. Label Agenda totals with their period and the selected day/week/month scope and active filters; preserve all existing calculations.

## Boundaries & Constraints

**Always:** Keep the readiness percentage derived from the same checklist items. Keep Agenda count definitions, business behavior, permissions, and provider integrations unchanged. Use only states the application already confirms.

**Never:** Add a global paused/serving state that is not represented by the system. Do not alter appointment, availability, provider, or filter calculations; do not write to hosted services or patient data.

</frozen-after-approval>

## Code Map

- `src/components/settings/ServiceAgentOverview.tsx` — readiness ring/list already share `serviceAgentReadiness`; the current `live` boolean incorrectly turns channel configuration plus an AI key into “Atendendo no WhatsApp”. Separate the channel label from the readiness summary here.
- `src/app/(dashboard)/assistente/page.tsx` — supplies the existing channel fact (`enabled`, access token, external ID); preserve this source, propagate failed reads as unknown, and do not infer a pause or live-serving mode.
- `src/config/service-agent.ts` — calculates the readiness checklist; keep its percentage/count logic and distinguish an unavailable channel lookup in the channel item's hint.
- `src/components/agenda/AgendaView.tsx` — header counts confirmed appointments across the fetched week; chips count the selected day or visible week after professional/unit/service filters, before the “Mostrar” choice.
- `src/components/agenda/AgendaMonthView.tsx` — month summary and chips are month-scoped; both apply selected filters. Preserve their current count definitions.
- `src/components/agenda/AgendaFilters.tsx` — renders the shared count chips for day, week, and month; add a short visible scope line and support unavailable counts when source data failed.

## Tasks & Acceptance

**Execution:**
- [x] `src/components/settings/ServiceAgentOverview.tsx`, `src/config/service-agent.ts`, and `src/app/(dashboard)/assistente/page.tsx` — distinguish configured channel state from readiness, preserve unavailable connection state, and remove the unverified “Atendendo” claim.
- [x] `src/components/agenda/AgendaView.tsx` and `src/components/agenda/AgendaMonthView.tsx` — state the header totals’ period, clarify scopes passed to filters, and avoid showing zero when source data is unavailable.
- [x] `src/components/agenda/AgendaFilters.tsx` — identify which day/week/month and selected filters the chips count, and show unavailable values as unavailable.
- [x] `docs/ux/PLANO_CORRECAO_PRIORIZADO_CRM_CLINICO.md`, `docs/ux/AVALIACAO_VISUAL_CRM_CLINICO.md`, `docs/codex/CURRENT_TASK.md`, and `MEMORY.md` — record the implemented behavior and validation limits.

**Acceptance Criteria:**
- When the WhatsApp channel is configured and checklist items are incomplete, the overview identifies that configuration and separately reports readiness; it does not say the assistant is serving.
- When the channel is inactive or incomplete, the overview identifies that condition without asserting that the assistant is paused.
- When the channel lookup fails, the overview reports its state as unavailable and the checklist explains the pending verification.
- The readiness percentage and completed-item count continue to come from the same checklist.
- When day view is active, Agenda filter counts identify the selected day; in week and month views they identify the displayed period.
- Agenda filter counts state that selected professional, unit, and service filters apply, and are independent of the “Mostrar” selection.
- The Agenda header identifies its whole week or month total separately from filter-chip counts.
- If appointment data failed to load, Agenda totals are presented as unavailable rather than zero.

## Implementation Notes

- The WhatsApp boolean means the channel configuration is enabled and has credentials/identifier; the UI calls it configured, not proof of a successful live response. A failed settings read remains unknown.
- Week header count and day/week/month filter-chip counts keep their original definitions. Missing source data is now visible as unavailable.

## Plan Change Log

## Review Triage Log

- low / patch: The review found the implementation checklist unchecked while code and completion notes were present; source changes were verified and the four implementation tasks are now marked complete.

## Verification

**Commands:**
- `git diff --check` — expected: no whitespace errors.

**Manual checks:**
- Rendered authenticated browser inspection requires a disposable clinical session; no such session was available in this turn.
