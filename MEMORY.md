# CRM Platform — memory

## 27/11/2026 — handoff from original CRM

The owner ended changes to the original product after merging PR #225. Its main commit is `5e3bf3dfcabba6200f02e53ffef0bce919e92675`, tree `de0085db57c53d0f7a324b656c4ce8f219e76be6`, identical to tested candidate `611a0a983fc66ffd1896f74382dfa51f083b1ede`.

509 automated tests; 458 authenticated matrix checks + 33 complementary cases passed. Four profiles, two synthetic organizations, 22 static administrative routes plus complementary editor/portal/public proposal cases, desktop/tablet/mobile and both themes; 355 screenshot files. This is an isolated QA baseline, not production acceptance or certification of every integration. See `docs/handoff/SOURCE_BASELINE.md` for evidence and limits.

The owner chose Claude with Claude Code to implement the new CRM Platform as an experiment. The new private repository was confirmed created, with an initial README; the handoff documentation is its bootstrap, not the application import. Preserve the old repository. Reuse the complete functional product rather than starting from scratch.

Portability findings at source: 1,007 tracked files, 10 exclude/review paths, seven environment-linked sources, 25 identity-linked application files, 37 environment variable names, 75 migration files with 74 distinct versions. No tracked .env.example or supabase/config.toml identified. Repeat discovery independently and resolve in the destination only. No secrets or customer data are included in this handoff.

## Next action

Complete the single authorized block in `docs/codex/CURRENT_TASK.md`. Update this memory with verified new repository SHA, actual outcomes and unresolved limitations.
