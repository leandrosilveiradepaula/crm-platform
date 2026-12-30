---
title: 'SaaS step 3: plans, limits, trial, cancellation and whole-company export'
type: feature
ticket: ''
created: '2026-12-30'
status: built
baseline_revision: '0e07152f7bfe46f41f426edc497708363894b635'
route: full
route_source: auto
risk: high
review: self
review_source: 'no reviewer agent was requested'
lenses_ran: []
review_loop_iteration: 0
context:
  - _bmad-output/research-saas-readiness/research-saas-readiness.md
  - _bmad-output/plan-saas-onboarding.md
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** Every clinic gets the same unlimited service. There is no plan, trial, usage limit (people, WhatsApp messages, AI calls), no way to cancel a clinic without losing track of why, and no way to hand a clinic its data back (LGPD portability).

**Approach:** Server-only plan catalog and per-clinic subscription (plan, trial, status, period), monthly usage counters, limits enforced where people are invited, WhatsApp goes out and AI is called. An expired trial or a cancelled subscription refuse access like a suspension. The operator script manages plans, trials, cancellation, usage and a per-table JSON export that leaves out secrets. Erasure stays a written procedure, never code. No payment gateway and no price in code: billing is recorded by the operator.

## Boundaries & Constraints

**Always:** Additive migration; new tables server-only (RLS on, nothing for anon/authenticated). A clinic with no subscription row has no limits and stays usable (companies from before this table). Limits are null = unlimited. Counters and limit checks fail open when storage is down (a counter outage must not stop care). Export leaves out every column that can hold a secret (names matching ciphertext, secret, token, password, api_key, private, credential, hash, salt) and the platform tables. Messages and screens in Portuguese with clinic vocabulary. Every operator action leaves a row in `organization_events`.

**Never:** No payment gateway, price, invoice or invented integration. No code that deletes a clinic's data; no automatic erasure. No change to Supabase Auth settings. No sub-agents. No push before checks pass locally; PR and merge only under the standing authorization.

## I/O & Edge-Case Matrix

| ID | Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----|----------|--------------|---------------------------|----------------|
| S-1 | No subscription | clinic without row | no limits, access as before | none |
| S-2 | Trial running | status trial, trial_ends_at in the future | access, limits of the plan apply | none |
| S-3 | Trial over | status trial, trial_ends_at in the past | sign-in refused with a trial-ended message; open sessions refused on next request | none |
| S-4 | Cancelled | status canceled | same refusal path with a cancelled message | none |
| U-1 | User limit | invite or reactivation or sign-up when active people plus pending invitations reach max_users | refused with a plan message | invitation replaced for the same e-mail does not count twice |
| U-2 | Message limit | outbound WhatsApp when the month's count reached the limit | not sent; person sees the plan message; nothing counted | a failed send gives the count back |
| U-3 | AI limit | AI call (clinic AI, transcription, shared-key routes) at the limit | refused with the plan message | none |
| U-4 | Counter down | counter RPC fails | action proceeds | logged without data |
| U-5 | Month change | first use in a new month (America/Sao_Paulo) | counts start at 0 | none |
| P-1 | Admin view | admin opens Equipe | plan, status, trial end, limits and the month's use, read-only | no subscription: "Sem limites" |
| E-1 | Export | operator asks for a clinic | one JSON file per table with rows of that clinic, manifest with counts and left-out columns, no secrets | unknown clinic refused; nothing written without --yes |
| E-2 | Export secrets | table with a secret-looking column | the column is not in the file | DB test fails if a secret-looking column is exported |
| O-1 | Operator plan | set-plan, start-trial, cancel | subscription row and event written; cancel never deletes data | unknown plan or clinic refused |

</frozen-after-approval>

## Code Map

- `supabase/migrations/20270213000000_platform_plans_usage_and_export.sql` -- new: plans, organization_subscriptions, organization_usage, organization_events, consume_usage, export_catalog, export_table_page
- `src/services/OrganizationService.ts` -- status becomes access (suspended / trial_ended / canceled); `isSuspended` kept as `isBlocked`
- `src/lib/auth-server.ts`, `src/app/login/actions.ts` -- use access; per-state sign-in message; user limit at sign-up
- `src/services/SubscriptionService.ts` (new), `src/config/subscription.ts` (new) -- limits, usage, consume/release, user capacity
- `src/services/WhatsAppService.ts` -- `line()` carries organizationId; sendTextOn/ImageOn/TemplateOn consume and give back; `describeWhatsAppError` passes the plan message
- `src/services/ServiceAgentLlmService.ts`, `TranscriptionService.ts`, `src/app/api/**` shared-key AI routes -- count and limit AI calls
- `src/services/TeamService.ts` -- user limit at invite and reactivation
- `src/app/(dashboard)/settings/actions.ts`, `src/components/settings/PlanUsageCard.tsx`, `UsersSettings.tsx` -- read-only view
- `scripts/lib/billing.mjs`, `scripts/provision-organization.mjs` -- plans, set-plan, start-trial, cancel, usage, export
- `test/helpers/fake-supabase.ts` -- add rpc for consume_usage; `test/tenant-query-scan.test.ts`, `test/organization-filters.test.ts` -- allowlist entries
- `docs/OPERATOR_GUIDE_ORGANIZATIONS.md`, `docs/CRM_SECURITY_HARDENING_20261026.md`, `docs/codex/CURRENT_TASK.md`, new `docs/ORGANIZATION_DATA_EXPORT_AND_ERASURE.md`

## Tasks & Acceptance

**Execution:**
- [x] migration -- tables, functions, grants
- [x] `src/config/subscription.ts`, `SubscriptionService.ts`, `OrganizationService.ts` -- access states and limits
- [x] `auth-server.ts`, `login/actions.ts` -- refusal per state, sign-up limit
- [x] `TeamService.ts` -- invite and reactivation limit
- [x] `WhatsAppService.ts` -- message limit
- [x] AI call points -- AI limit
- [x] settings action, `PlanUsageCard.tsx`, `UsersSettings.tsx` -- admin view
- [x] `scripts/lib/billing.mjs`, CLI -- operator commands and export
- [x] tests: services, WhatsApp/AI/Team limits, script, `test/database/verify_plans_usage_export_pg.py` plus workflow step
- [x] docs

**Acceptance Criteria:**
- WHEN the hosted clinic has no subscription row, the system shall behave exactly as before.
- WHEN an export runs on the replayed database, the system shall list every table with `organization_id` except the platform tables and no file shall hold a column matching the secret pattern.

## Implementation Notes

- Built as planned, directly (no sub-agent). Access states live in `OrganizationService.access` (one cache); limits in `SubscriptionService`, which fails open on a storage error *and* on a thrown error.
- `export_catalog` omits columns by name pattern (also benign ones such as `api_key_hint`, `message_hash`); the manifest lists them. All tenant tables in the hosted database have `organization_id` (only auth_attempts, organizations and web_push_keys do not).
- Tests that mock the admin client by call order (`server-admin-actions-rbac`) now mock `SubscriptionService`; a stale allowlist entry for `OrganizationService` was removed (the scan sees the neighbouring `organization_id`).
- Added `test/e2e/run-plan-usage-component.mjs` (+ harness) and a CI step for it.
- Gaps kept: `/api/email/sync` AI calls are not counted; export has no bucket files; erasure is a written procedure only.

## Plan Change Log

## Review Triage Log

Self review only (no reviewer agent requested). Known limits are in Implementation Notes and the hardening document, section 8.

## Design Notes

- No FK from `organization_usage` and `organization_events` to organizations (same reason as step 2); the subscription row does have one.
- The admin view sits in Equipe, not a new tab, to keep both settings layouts and their registries untouched.
- Export is operator-run: the clinic of a cancelled subscription cannot sign in, and a server action would hit the request time limit on large clinics.

## Verification

- `npx tsc --noEmit -p .`; `npx vitest run`; Postgres 16 replay plus all DB scripts; `npm run build`; local browser checks.
