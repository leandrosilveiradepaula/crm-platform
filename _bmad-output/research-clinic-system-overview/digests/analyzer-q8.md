# Analyzer Q8 — tests and migrations (@ 63b259f)
- 146 migrations (2024:17, 2026:101, 2027:28), last 20270130000000_platform_rooms.sql; pinned by test/platform-database-baseline.test.ts.
- test/: ~150 vitest files (+ fixtures, e2e runners); database replay in test/database (Pix/OFX, partial Pix) and scripts/verify_crm_*_pg.py; e2e in test/e2e.
- CI crm-validation.yml (push/PR to main): tsc, vitest, build, proposal PDF render, agenda navigation, a11y, design-token checks. Postgres workflows: pix-ofx (path-filtered), service-desk, tenant-security. Authenticated e2e: hosted lane gated by repo variable; local lane manual (workflow_dispatch).
- 17 services with zero test mentions: Account, ActivityAi, Activity, AppointmentPlan, Asset, Automation, Contact, Contract, Deal, Handover, OwnerTvLink, PixReceipt, Product, RefundReceipt, Sales, ServiceContract, Team.
- Not shown by code: which checks are required in GitHub settings.
