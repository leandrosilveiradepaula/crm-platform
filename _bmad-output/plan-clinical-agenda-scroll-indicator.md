---
title: 'Clarify the clinical Agenda horizontal scroll indicator'
type: bugfix
ticket: ''
created: '2026-12-21'
status: built
baseline_revision: '1528db1f36eb815888e77771f94a258da5d3a530'
route: oneshot
route_source: pinned
risk: low
review: none
review_source: pinned
lenses_ran: []
review_loop_iteration: 0
context:
  - src/design-system/tokens.css
  - src/components/agenda/AgendaView.tsx
---

## Intent

**Problem:** The Agenda's right edge looks abruptly cut when more professional columns are available to the right, so the horizontal scrolling affordance is easy to miss.

**Approach:** Make the existing conditional right-edge fade more perceptible while retaining the current overflow detection and removing the cue when the user reaches the end.

## Implementation Notes

Expanded the Agenda's existing conditional mask from 2.25rem to a 4rem fade, with a midpoint opacity stop to make the edge cue easier to notice. The scroll measurement, responsive breakpoint, and other screens remain unchanged. Updated `src/design-system/tokens.css`.

## Verification

**Commands:**
- `git diff --check` -- no whitespace errors.

**Manual checks:** Inspect the Agenda at its initial horizontal position and at the scroll end in the deployed Preview; confirm the fade is visible only while columns remain to the right.
