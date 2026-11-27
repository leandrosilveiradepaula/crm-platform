# CRM Platform

Private, modular, multi-tenant and configurable CRM platform derived from the existing CRM Infodive.

**Status: P0 import in progress on branch `platform/initial-import` (draft PR). Not certified yet.** The original product is preserved. The next implementation block is a clean, audited import and isolated certification, not a rewrite.

- [Claude Code instructions](CLAUDE.md)
- [Current authorized task](docs/codex/CURRENT_TASK.md)
- [Certified source baseline and handoff](docs/handoff/SOURCE_BASELINE.md)
- [Engineering governance](AGENTS.md)
- [Project memory](MEMORY.md)
- [Import inventory](docs/handoff/IMPORT_INVENTORY.md) · [Database baseline](docs/handoff/DATABASE_BASELINE.md)

## Local development

```bash
npm ci
cp .env.example .env.local   # fill with your own local values
supabase start                # applies supabase/migrations to a local stack
npm run dev
```

Checks: `npx tsc --noEmit`, `npm test`, `npm run build`, `psql ... -f scripts/verify_platform_bootstrap.sql`.

All development and deployment targets for this platform must be independent of CRM Infodive. No production deployment or hosted database changes are authorized by this bootstrap.
