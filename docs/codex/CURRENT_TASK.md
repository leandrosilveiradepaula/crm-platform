# P0 — Importação limpa e certificação da base independente

Status: gates green on `platform/initial-import` (PR #1), awaiting human review and merge. Items marked [x] are implemented and verified by the destination CI on the PR head. Screenshot review by a person is still open: the agent environment cannot download CI artifacts. Start from current private destination main. Read CLAUDE.md and AGENTS.md.

Goal: transfer and adapt the existing application as one cohesive initial block, preserving the original.

## Deliverables and acceptance gates

- [x] Verify destination is private, origin read-only, pinned SHA and tree match the handoff. Use an isolated source checkout; never add the origin as a push remote.
- [x] Enumerate tracked files; classify include / adapt / exclude. Perform content-level credential and sensitive-data review, inspect binary assets and scripts; record sanitized path-based inventory. Use an explicit reviewed allowlist before committing anything. No copying origin Git history, dumps, secrets, linked metadata or private screenshots.
- [x] Import legitimate application sources, tests, lockfile, and reviewed documentation. Keep new governance files; reconcile old workflow paths/branch filters and avoid old deployment hooks.
- [x] Centralize identity/brand, environment variables and optional integrations; introduce placeholder-only configuration templates. Keep existing semantic Design System and functional behavior.
- [x] Prepare independent database configuration and migration baseline in the new repository, resolve duplicate migration version only in destination, verify deterministic fresh bootstrap in disposable environment. Verify final RLS, RPC grants and tenant isolation; report failures, do not hide them.
- [x] Rebuild the app and run existing automated tests, TypeScript and build. Preserve prior coverage (509 baseline tests, 458+33 prior real checks; explain any legitimate changes). Run real authenticated QA using four roles and two synthetic tenants, including commercial persistence, editor/public proposal/portal, orders, access boundaries, WCAG and responsive states. No calls to external services. No reliance on fabricated results or old screenshots as new evidence.
- [ ] Provide exact candidate SHA, source provenance, sanitized inventory, fresh test receipts, screenshot review, remaining limitations and a single human-reviewed PR. Keep draft until gates pass. Human merge only.
  - Done except the visual review of the CI screenshot artifact, which needs a person (see MEMORY.md).

## Not authorized

No writes to CRM Infodive, no new hosted project or production deployment, no credential access/copy, no real customer data, no feature expansion or clinical workflows, no automatic merge. Do not enable external integrations or paid resources. Do not certify the platform from source QA alone.

If external access is genuinely blocked, preserve completed work and request the minimum necessary action with a direct link. Do not create alternative projects or repeat routine approval requests.

## Follow-up — ambiente hospedado de staging (28/11/2026)

- [x] Código no repositório: workflow manual `crm-staging-qa.yml`, verificação de alvo, espera de Preview por SHA, `vercel.json` sem deploy de produção pela `main`, testes de contrato.
- [ ] Proprietário: criar Supabase e Vercel de staging, cadastrar variáveis e segredos e ligar `CRM_STAGING_LANE` (passo a passo em `docs/handoff/STAGING_ENVIRONMENT.md`).
- [ ] Primeira execução real da workflow e registro do resultado com o SHA.
