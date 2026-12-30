---
title: 'SaaS step 4: scheduled-job visibility, app-level two-step sign-in (TOTP), security headers and operation runbooks'
type: feature
ticket: ''
created: '2026-12-30'
status: built
baseline_revision: '6210578abe9f557fa0f9c63dcc55d7a6ef05e48e'
route: full
route_source: auto
risk: high
review: self
review_source: 'no reviewer agent was requested'
lenses_ran: []
review_loop_iteration: 0
context:
  - _bmad-output/research-saas-readiness/research-saas-readiness.md
  - _bmad-output/plan-saas-plans-limits-export.md
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** Failures of the scheduled jobs vanish (swallowed), nobody is told when the site is down, health data sits behind a password alone, HSTS and the safe part of CSP are missing, and the operation procedures (homologation, backup, key rotation) are not written down.

**Approach:** Record every scheduled-job run in a server-only table and expose it to the operator (script and secret-protected route), plus a public health route and a scheduled GitHub uptime check. Add optional two-step sign-in with TOTP implemented in the application (no Supabase Auth change), enforceable per clinic. Add HSTS and a safe CSP subset. Write the runbooks; provision nothing.

## Boundaries & Constraints

**Always:** Additive migration; new tables server-only (RLS on, nothing for anon/authenticated). TOTP secrets sealed with `sealSecret`; recovery codes stored only as hashes and shown once. Second step reuses `AuthGuardService` limits. Job and health output carries no personal data. Recording a job run never breaks the job (fails open); the MFA step fails closed. Portuguese UI/docs with clinic vocabulary; English code and commits. Operator writes need `--yes`.

**Never:** No change to Supabase Auth settings or hosted infrastructure; no new paid service or dependency for TOTP; no environment/backup provisioning (runbooks only); no gateway; no script that re-encrypts or deletes data. No sub-agents. Enforcement is never turned on when the sealing key is not configured. Existing sessions are not ended when a policy or enrollment changes.

## I/O & Edge-Case Matrix

| ID | Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----|----------|--------------|---------------------------|----------------|
| J-1 | Job succeeds | cron route runs | row `ok` with counts, duration | recording failure ignored |
| J-2 | Job step fails | a step that used to be swallowed throws | row `partial`/`failed` naming the step and a short error; HTTP answer unchanged | none |
| J-3 | Job silent | no run for 36 h | `ops-status` and status route mark it `stale` | none |
| H-1 | Health | GET /api/health | 200 `{status:'ok'}` when the database answers; 503 otherwise; no data | none |
| H-2 | Status route | wrong or missing secret | 401 | closed without a configured secret |
| M-1 | Enroll | signed-in person gives the password | secret and QR; code confirms; 8 recovery codes shown once | wrong password or code: refused, counted |
| M-2 | Sign-in with MFA | password ok, MFA enrolled | no session yet; 6-digit code or recovery code completes it | wrong code counted; 5 in 15 min lock |
| M-3 | Replay | same TOTP step used twice | second use refused | none |
| M-4 | Recovery code | valid unused code | accepted once, then spent | reuse refused |
| M-5 | Clinic requires MFA | person not enrolled signs in | enrollment is part of the sign-in; no session before it ends | key not configured: refused with a message |
| M-6 | Turn policy on | admin turns it on | audited; refused when key is not configured | none |
| M-7 | Disable | person gives password and a current code | removed; refused when the clinic requires it | counted |
| M-8 | Lost device and codes | operator runs `mfa-reset --email` | enrollment and codes removed, event written | unknown person refused |
| S-1 | Headers | any page | HSTS and CSP subset (object-src, base-uri, form-action, frame-ancestors); chat page keeps `frame-ancestors *` | none |

</frozen-after-approval>

## Code Map

- `src/app/api/cron/*/route.ts` (5) -- wrap work with the run recorder; stop hiding the swallowed steps of `appointment-reminders`
- `src/app/login/actions.ts`, `src/app/login/page.tsx` -- second step after password and profile checks; session creation moves to one helper
- `src/services/AuthGuardService.ts`, `src/config/auth-guard.ts` -- new buckets `mfa:user`, `mfa:ip`
- `src/lib/secret-box.ts` -- also open with `CRM_SECRETS_KEY_PREVIOUS` (rotation)
- `src/lib/admin-audit.ts` -- event `mfa.policy`
- `src/components/settings/SecurityTab.tsx` + `src/app/(dashboard)/settings/password-actions.ts` neighbours -- card for two-step sign-in and clinic policy
- `src/lib/public-routes.ts` -- `/api/health`, `/api/ops/status` (own secret check)
- `next.config.ts`, `test/` for headers; `scripts/provision-organization.mjs` + `scripts/lib/` -- `ops-status`, `mfa-reset`, `mfa-policy`
- `.github/workflows/uptime-check.yml`, `.github/workflows/crm-pix-ofx-postgres.yml` (DB script), `crm-validation.yml` (component QA)
- Reuse `test/helpers/fake-supabase.ts`, `test/e2e/component-qa/` harness pattern of plan-usage; `qrcode` is already a dependency

## Tasks & Acceptance

**Execution:**
- [ ] `supabase/migrations/20270214000000_platform_operations_and_mfa.sql` -- `cron_runs`, `user_mfa`, `mfa_recovery_codes`, `organizations.require_mfa`; server-only grants
- [ ] `src/lib/totp.ts`, `src/services/MfaService.ts`, `src/config/mfa.ts` -- RFC 6238, sealed secret, replay guard, recovery codes, policy
- [ ] `src/lib/cron-run.ts`, cron routes, `src/app/api/health`, `src/app/api/ops/status` -- recorder and routes
- [ ] login actions/page, `SecurityTab` card, auth-guard buckets, audit event -- the flow and screens
- [ ] `next.config.ts`, `scripts/*`, workflows -- headers, operator commands, uptime check
- [ ] `docs/OPERATIONS_RUNBOOKS.md`, operator guide, hardening doc section 9, `CURRENT_TASK.md` -- runbooks and record
- [ ] tests: totp vectors, MfaService, login flow, cron recorder, routes, headers, scripts, DB script, component QA

**Acceptance Criteria:**
- J-1..J-3, H-1, H-2: covered by unit tests and the DB script.
- M-1..M-8: covered by unit tests of the service and the login actions; DB script proves grants and replay column.
- S-1: a test reads the headers from `next.config.ts`.
- WHEN the MFA card renders in light and dark themes at three sizes, the system shall pass axe A/AA.

## Implementation Notes

Built inline (no sub-agents). Decisions beyond the plan: statuses of a run are `ok`/`partial`/`failed`; the per-clinic `agenda-alerts` check (token path, every few minutes) is not recorded; `mfa-optional` (operator) only turns the requirement off, turning it on is the clinic administrator's action because it needs the sealing key; enrollment inside the sign-in uses the same pending cookie as verification (mode `enroll`); `export_catalog()` was redefined in the same migration to leave out `user_mfa` and `mfa_recovery_codes`; `openSecret` falls back to `CRM_SECRETS_KEY_PREVIOUS`. `changeOwnPassword` was not touched (no limiter of its own: left in the limits note). The MFA actions in Configurações count wrong passwords and codes in the `mfa:*` buckets.

## Plan Change Log

## Review Triage Log

Self review of the diff (no reviewer agent was requested). Checked: the only place that opens a session is `openSession` in `src/app/login/actions.ts` (grep of `isLoggedIn = true`, `.userId =`, `.organizationId =`), so no sign-in path skips the second step; the administrator link for a new password and the OAuth callback do not open a session; forms in the app only post to this site, so `form-action 'self'` breaks none; the pending cookie is sealed, expires in 5 minutes, and a token made for the Configurações enrollment is refused at sign-in.

| Verdict | Route | Finding and evidence |
|---|---|---|
| low | defer (documented) | A person who knows only the password can enroll their own authenticator first when the clinic requires the step and the real person has not enrolled yet; the operator's `mfa-reset` undoes it. Inherent to enrolling at first sign-in; noted in the limits of section 9. |
| low | defer (documented) | `changeOwnPassword` has no attempt limiter of its own (older code; the new MFA actions have one). |
| low | defer (documented) | Changing `SESSION_SECRET` invalidates unused recovery codes (HMAC keyed by it); written in the runbook. |

## Design Notes

Pending login state is an iron-sealed cookie (5 min) holding user, clinic, access token and, for enrollment, the unconfirmed secret; no session exists until the code is accepted. Enrollment in Configurações returns a sealed blob with the unconfirmed secret so nothing unconfirmed is stored. TOTP: SHA-1, 6 digits, 30 s, ±1 step, last accepted step stored per person.

## Verification

**Commands:**
- `npx tsc --noEmit -p .` -- clean
- `npx vitest run` -- only the 9 known baseline failures
- `npm run build` -- ok
- Postgres 16 replay plus all DB scripts -- pass

**Manual checks (if no CLI):**
- Local browser checks of the MFA card and second step; hosted read-only checks after the migration is applied.
