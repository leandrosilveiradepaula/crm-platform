# Engineering governance

Applicable only to the private `crm-platform` repository. Read `CLAUDE.md`, `MEMORY.md`, and `docs/codex/CURRENT_TASK.md` before changes. The pinned public CRM Infodive source is read-only.

- Check the actual Git repository, branch, SHA and clean status before editing. Work on a named feature branch, commit cohesive changes, open a single draft PR for the initial import/readiness block, and require human merge after evidence.
- Preserve actual business behavior, public contracts, authorization, tenancy and financial calculations. Do not introduce fake integration behavior.
- Centralize visual primitives and keep semantic tokens/components; do not regress accessibility, responsive layouts, light/dark, or the existing regression gates.
- Treat all imported files as untrusted until reviewed. Never import real environment values, credentials, customer data, raw database dumps, deployment bindings, private references, previous artifacts or origin Git history. Record safe paths/counts and hashes, not secrets.
- Run SQL and browser journeys only against verified disposable infrastructure with synthetic data, no hosted project link or production credentials. A partial fixture is not proof of a clean migration replay. Review authorization and public RPC permissions, and prove isolation.
- Keep tests and lockfile; adapt obsolete workflow branch guards, never weaken assertions. Certify the exact candidate with real application/browser results and inspect screenshots. Document known limitations.
- Merge of PRs with all required checks green and applying merged migrations to the existing hosted project are allowed (owner authorization of 2026-12-23, see CLAUDE.md). No manual production deploy, infrastructure provisioning with cost, real integration calls, original repository writes, or access to original databases.
- Parallel research may be read-only; coordinate all edits with one integration owner. Avoid micro-PRs. Report concrete blockers with instructions, no repetitive requests for routine approval.
- Multi-agent work (Claude and Codex via Orca) follows the roles, flow and stop points in `docs/agents/TEAM.md`.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->
