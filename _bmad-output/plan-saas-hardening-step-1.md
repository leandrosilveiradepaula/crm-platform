---
title: 'SaaS hardening, step 1: database grants, tenant query scan, dependency scans, alert cron'
type: chore
ticket: ''
created: '2026-12-30'
status: built
baseline_revision: '3b8ad42576d281755632c8bbf33caafbc049b78b'
route: full
route_source: auto
risk: medium
review: self
review_source: 'no reviewer agent was requested'
lenses_ran: []
review_loop_iteration: 0
context:
  - _bmad-output/research-saas-readiness/research-saas-readiness.md
---

<frozen-after-approval reason="human-owned intent — do not modify unless human renegotiates">

## Intent

**Problem:** The signed-in database role (`authenticated`) can read and change 32 old CRM tables (patients live in `leads`) straight through the public API, bypassing the role matrix the server enforces. Nothing fails a build when a server query forgets the organization filter. No dependency or secret scan runs. The `agenda-alerts` route exists but is not scheduled.

**Approach:** Revoke every table and sequence privilege from `authenticated` (the app never uses it) and make new tables follow; prove it on a replayed PostgreSQL. Add a test that scans every service-role query for the organization filter, with a justified allowlist. Add Dependabot, an advisory `npm audit` and a secret scan to CI. Schedule `agenda-alerts` once a day.

## Boundaries & Constraints

**Always:** Additive migration, never edit an applied one. Server keeps working through `service_role`. Scans never block the existing validation job (advisory or separate workflow). English code and commits, Portuguese docs.

**Never:** No hosted change except applying the migration after merge. No push or PR before the owner asks. Do not touch the other two untracked `_bmad-output` folders. No sub-agents.

## I/O & Edge-Case Matrix

| ID | Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----|----------|--------------|---------------------------|----------------|
| G-1 | Signed-in role reads a CRM table | `SET ROLE authenticated; SELECT … FROM public.leads` after replay | permission denied (42501) | none |
| G-2 | Any public table | privilege check for `authenticated` and `anon` | no table, column or sequence privilege | test fails and names the table |
| G-3 | Table created later | `CREATE TABLE` by the migration role after the migration | `authenticated` has no privilege on it | test fails |
| G-4 | Service role | server queries after the migration | unchanged | none |
| Q-1 | Query without organization filter | a `.from()` on a tenant table, not in the allowlist | scan test fails and prints file, table and snippet | add the filter or a justified allowlist entry |
| Q-2 | Insert whose payload carries the organization | payload built within 45 lines above | accepted | none |
| Q-3 | Stale allowlist entry | entry no longer matches any call | test fails | remove the entry |
| C-1 | Alert route | `vercel.json` crons | `/api/cron/agenda-alerts` once a day | none |

</frozen-after-approval>

## Code Map

- `supabase/migrations/20261026204500_crm_authoritative_tenant_rls.sql:211-213` -- earlier grants kept on `profiles`; this block supersedes them.
- `test/database/supabase_platform_shim.sql:46-52` -- replay shim reproduces Supabase default grants; new test relies on it.
- `test/database/verify_waitlist_offers_pg.py` -- pattern for DB scripts (isolated DSN guard); `.github/workflows/crm-pix-ofx-postgres.yml` -- where to add the step.
- `test/platform-database-baseline.test.ts` -- list of migrations to extend.
- `src/lib/supabase/server.ts`, `src/utils/supabase/*` -- user-scoped clients; only `auth.*` calls use them, no tables. Leave them.
- `src/app/(dashboard)/service-desk/service-desk-client.tsx:106-113` -- browser uses the anon key only for a signed storage upload; unaffected.
- `vercel.json` -- crons; `src/app/api/cron/agenda-alerts/route.ts` -- exists, secret-protected.
- `.github/workflows/crm-validation.yml` -- do not change; new scans go in new workflows.
- Scan prototype findings: 936 `.from()` calls in 118 service-role files, 56 without a visible organization filter; all reviewed: inserts whose payload carries `organization_id`, by-id reads of the verified user's own profile, storage calls scoped by path, token or webhook lookups, global tables (`web_push_keys`). No breach found. 3 RPCs without organization are public bearer-token calls.

## Tasks & Acceptance

**Execution:**
- [x] `supabase/migrations/20270211000000_platform_revoke_authenticated_table_access.sql` -- revoke all table and sequence privileges on `public` from `authenticated`; revoke default privileges for the migration role and `postgres` when present
- [x] `test/database/verify_authenticated_access_pg.py` -- assert G-1…G-3 on the replayed database
- [x] `.github/workflows/crm-pix-ofx-postgres.yml` -- run the new script
- [x] `test/platform-database-baseline.test.ts` -- list the new migration
- [x] `test/tenant-query-scan.test.ts` -- scan service-role files (Q-1…Q-3) with the allowlist and reasons
- [x] `.github/dependabot.yml`, `.github/workflows/crm-security-scans.yml` -- weekly updates; advisory `npm audit`; secret scan; pinned actions
- [x] `vercel.json` -- add the daily `agenda-alerts` cron (C-1)
- [x] `docs/CRM_SECURITY_HARDENING_20261026.md` (new section), `docs/codex/CURRENT_TASK.md` -- record the change and results

**Acceptance Criteria:**
- G-1, G-2, G-3: the new PostgreSQL script prints its OK marker after the full replay.
- Q-1: the scan test passes today and fails when a service-role `.from()` on a tenant table loses its organization filter.
- The full vitest run shows no new failure beyond the known Windows baseline.

## Implementation Notes

Implemented inline, no sub-agents. Also revoked from `anon` (not only `authenticated`): the DB test showed new tables still opened to `anon` by default privileges. Scan test: 21 allowlisted calls, each with a reason; all 56 unfiltered candidates were read by hand. `npm audit` found 5 high and 1 moderate production vulnerabilities (`exceljs`, `pptxgenjs`, and their dependencies); fixes need major version changes, so they stay out of this block. `agenda-alerts` runs once a day here, but the route expects a call every few minutes. Checks: `tsc` clean; full vitest only the 9 known baseline files (6 tests); Postgres 16 replay plus `verify_authenticated_access_pg.py` prints its OK marker, and the five earlier DB scripts still pass.

## Plan Change Log

## Review Triage Log

Self-review of the diff: no defect found. Residual risks: the hosted `REVOKE` is untested against the real project until the dry run; the scan is textual.

## Design Notes

The scan is textual on purpose: it reads each `.from('table')` chain to its closing `;` and looks for `organization_id`/`organizationId`; for `insert`/`upsert` it also looks 45 lines up, where the payload is built. Allowlist keys are `file::table::n` (n-th unfiltered call of that table in the file) with a written reason, so it cannot hide a new call silently.

## Verification

**Commands:**
- `npx vitest run test/tenant-query-scan.test.ts test/platform-database-baseline.test.ts` -- expected: pass
- `npx tsc --noEmit -p .` -- expected: clean
- `npx vitest run` -- expected: only the known baseline failures
- Postgres 16 container replay plus `python test/database/verify_authenticated_access_pg.py` -- expected: prints the OK marker
