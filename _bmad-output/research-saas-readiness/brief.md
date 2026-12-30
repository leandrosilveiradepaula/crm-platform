# Brief
Commit: 3b8ad42576d281755632c8bbf33caafbc049b78b (3b8ad42), branch claude/after-waitlist-offer
Budgets: 15 files per question; validation normal. No sub-agents (firewall not in force).
Excluded: _bmad-output/, _bmad/, docs/codex/
Questions:
1. how does login/session/password recovery/MFA/rate limiting work?
2. how are users created/invited, which roles/permissions exist, where are they checked?
3. where does organization isolation live (queries, RPCs, storage, API routes, public pages, webhooks, cron)? (what touches organization_id)
4. which tables/buckets have RLS and which grants (repo + hosted read-only)?
5. how does an organization start and end (signup, provisioning, plans, limits, trial, suspension, cancel, export/delete)?
6. where do integration credentials live (per org vs global) and how are they stored?
7. where do branding and per-organization configuration live?
8. what operational protections exist (headers, rate limits, audit, logs, scans, backups)?
9. how do environments, migrations, CI gates and deploy work; what plan limits apply?
10. how are these areas tested?
