---
title: 'SaaS step 2: organizations, operator provisioning, admin password links, login guard'
type: feature
ticket: ''
created: '2026-12-30'
status: built
baseline_revision: '4ae3917ba08d68a561aab200848a944a84b8a0b1'
route: full
route_source: auto
risk: high
review: self
review_source: 'no reviewer agent was requested'
lenses_ran: []
review_loop_iteration: 0
context:
  - _bmad-output/research-saas-readiness/research-saas-readiness.md
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** A company exists only as a UUID inside `profiles`, so every new customer needs hand-written SQL; nobody can suspend a company; a person who loses a password depends on the operator; and sign-in has no attempt limit.

**Approach:** An `organizations` table (status active/suspended) enforced at sign-in and on every privileged request. A local operator script that creates a company with its first administrator invitation (no public sign-up page). Password recovery without an e-mail sender: an administrator issues a single-use, 24-hour "new password" link; the operator can do the same for a locked-out administrator. A failed-attempt counter per e-mail and per IP with a temporary lock, also on link redemption.

## Boundaries & Constraints

**Always:** Additive migration. Tokens are random 256-bit values stored only as SHA-256. Generic messages never say whether an account exists. A password change or reset ends every other session of that person. Server-only tables (RLS on, no grant to `anon`/`authenticated`). Clinic vocabulary; UI text in Portuguese.

**Never:** No public sign-up or company-creation route. No change to Supabase Auth settings. No hosted change except applying the migration after merge. No push or PR before the owner asks. No sub-agents. Do not touch the two other untracked `_bmad-output` folders. No e-mail sending.

## I/O & Edge-Case Matrix

| ID | Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----|----------|--------------|---------------------------|----------------|
| O-1 | Active company | sign-in and privileged request | allowed | none |
| O-2 | Suspended company | correct password | refused with "conta suspensa"; any existing session refused on the next request | none |
| O-3 | Provision | name and admin e-mail | company row plus pending admin invitation; link printed | refuses empty name or bad e-mail |
| P-1 | Admin issues link | member of the same company, active, not the admin themself | token shown once, stored hashed, older unused links revoked | other company or self refused |
| P-2 | Redeem | valid token and acceptable password | password set, token used, sessions of that person invalidated | invalid, used, expired or revoked token: generic error and a failure counted |
| P-3 | Redeem twice | same token | second attempt refused | generic error |
| L-1 | Wrong password | five failures per e-mail in 15 min | locked 15 min, generic message, even for an unknown e-mail | none |
| L-2 | Many e-mails from one IP | 20 failures per IP in 15 min | IP locked 15 min | none |
| L-3 | Success | correct password | e-mail counter cleared | none |
| L-4 | Counter storage down | database error | sign-in still works, error logged | fail open |
| S-1 | Session before a reset | cookie issued before `session_not_before` | refused | none |

</frozen-after-approval>

## Code Map

- `src/lib/auth-server.ts:41-60` -- `requireSessionContext`; add `session_not_before` and the company status here (every action goes through it).
- `src/lib/session.ts` -- add `issuedAt` to session data.
- `src/app/login/actions.ts:13-76,83-159` -- sign-in and invitation sign-up; add the guard and the suspended check.
- `src/app/(dashboard)/settings/password-actions.ts` -- own password change; end other sessions.
- `src/services/TeamService.ts`, `src/app/(dashboard)/settings/actions.ts:65-98` -- team actions; add the link action (audited via `requireAuditedAdminAction`, `src/lib/admin-audit.ts:7-60`, `src/config/audit-labels.ts:12`).
- `src/components/settings/UsersSettings.tsx`, `InviteUserModal.tsx` -- UI pattern for the new button and modal.
- `src/lib/public-routes.ts` -- add the public reset link pattern.
- `src/app/login/page.tsx` -- add the "esqueceu a senha" hint.
- `scripts/` -- operator script; `supabase/migrations/20261026204500_*` and `20270211000000_*` -- grant style.
- `invitations.invited_by` is NOT NULL: relax it for the first administrator.

## Tasks & Acceptance

**Execution:**
- [x] `supabase/migrations/20270212000000_platform_organizations_and_login_guard.sql` -- organizations, login attempts and functions, reset tokens, `session_not_before`, invited_by nullable
- [x] `src/config/password-reset.ts`, `src/config/auth-guard.ts` -- tokens, limits, messages
- [x] `src/services/AuthGuardService.ts`, `OrganizationService.ts`, `PasswordResetService.ts`
- [x] `src/lib/session.ts`, `src/lib/auth-server.ts`, `src/app/login/actions.ts`, `password-actions.ts` -- session version, company status, guard
- [x] `src/app/redefinir-senha/**`, `src/lib/public-routes.ts`, `src/app/login/page.tsx` -- public page
- [x] `TeamService`, settings actions, audit config, `UsersSettings.tsx`, new modal -- admin link
- [x] `scripts/provision-organization.mjs`, `scripts/lib/provisioning.mjs` -- operator tool
- [x] tests: service tests with a fake database, script tests, `test/database/verify_organizations_pg.py` plus workflow step
- [x] docs: `docs/` guide, `CURRENT_TASK.md`

**Acceptance Criteria:**
- Every row of the matrix is covered by a passing test.
- The PostgreSQL script prints its marker after the full replay and shows the new tables closed to `anon` and `authenticated`.
- `tsc`, the full test run (only the known baseline failures), ESLint and the build pass.

## Implementation Notes

- Built as planned. No foreign key from `profiles`/`invitations` to `organizations` (many fixtures name a company by id alone); a company without a row counts as active.
- Counters fail open (a counter outage must not lock a clinic out). Keys are HMAC-SHA256 with `SESSION_SECRET`.
- Checks: 35 new tests, tsc, build, design lint, Postgres 16 replay with all seven DB scripts, full vitest (only the 9 known baseline files / 6 tests fail). ESLint shows two `any` that exist at HEAD.
- Not done: browser checks of the new page/modal/login notice (deferred to before any PR); real Supabase Auth calls.

## Plan Change Log

## Review Triage Log

Self review only (no reviewer agent requested). Known limits: link delivered by hand; suspended company still receives cron-driven messages; textual tenant scan.

## Design Notes

Counters live in one table keyed by (bucket, HMAC of the value), so no e-mail or IP is stored in clear. The failure register is one atomic SQL function. Redemption claims the token first (`used_at`), then sets the password, and releases the claim if the password change fails, as invitations already do.

## Verification

**Commands:**
- `npx vitest run test/organizations.test.ts test/password-reset.test.ts test/auth-guard.test.ts test/provisioning-script.test.ts` -- expected: pass
- `npx tsc --noEmit -p .` -- expected: clean
- `npx vitest run` -- expected: only the known baseline failures
- Postgres 16 replay plus `python test/database/verify_organizations_pg.py` -- expected: marker printed
- `npm run build` -- expected: success
