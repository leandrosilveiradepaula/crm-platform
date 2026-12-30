---
topic: clinic system feature benchmark
type: competitive
decision: Which features and improvements to build next in the clinic variant of the CRM
preset: deep
created: 2026-12-30T10:02
---

- (decision) Plan: breadth-first, run inline by the coordinator (subagents none; web pages read through the web-fetch stand-in), deep preset (12 sources/round, depth 3), validation normal with primary sources preferred. Dimensions: (1) parity with Clinica Total, (2) clinical record and documents, (3) agenda and no-shows, (4) patient and family self-service, (5) WhatsApp and AI, (6) management and team, (7) security, privacy, fiscal and regulation 2026-2027, (8) user voice. Surfaces: harness web search and web page reader; no MCP search tools for this topic.
- (decision) Proceeded without waiting at the plan gate: the request already fixes scope and depth, the work is reversible, and the project instructions ask not to request approval for reversible steps. Plan was shown in chat.
- (claim) ref=[17] status=verified class=platform-policy pub=2026-11 — WhatsApp webhooks may omit the phone number for username users; BSUID identifies them (Meta, 360dialog, Twilio)
- (claim) ref=[18] status=verified class=pricing pub=2026-10 — Service messages are charged after 1,000 per month per number since 2026-10-01 (Meta, Dualhook)
- (claim) ref=[25] status=verified class=pricing pub=2026-12 — Supabase Free has no automatic backups and pauses idle projects; the hosted organization is on Free (pricing page, docs, connector read)
- (claim) ref=[27] status=unverified class=platform-policy pub=2026-10 — Vercel Hobby is limited to personal or non-commercial use (single primary source)
- (claim) ref=[5] status=unverified class=regulatory pub=2025-12 — CFP AI guide asks for informed consent to record/transcribe and not to input patient names (single primary source)
- (claim) ref=[4] status=verified class=regulatory pub=2022-06 — CFP 13/2022: service contract, written guardian authorization for minors, written consent to record
- (claim) ref=[21] status=verified class=regulatory pub=2022-07 — Regulated plans cannot cap psychology sessions since 2022-08 (ANS news; later amendments not checked)
- (claim) ref=[30] status=verified class=regulatory pub=2026-11 — National NFS-e mandatory for Simples ME/EPP since 2026-11-01; IBS/CBS on the invoice from 2027-01-01 (Machado Meyer, Radar)
- (claim) ref=[1] status=unverified class=features pub=2026-12 — Clinica Total offers record templates, attachments, e-signature, AI transcription, NFS-e, online booking; no TISS (vendor pages)
- (claim) ref=[2] status=unverified class=pricing pub=2026-12 — Clinica Total plans at R$ 119.90 and R$ 219.90 per month with two simultaneous agendas (vendor page)
- (claim) ref=[12] status=unverified class=evidence pub=2015-09 — Stating the cost of a missed appointment in the SMS lowered non-attendance from 11.1% to 8.4% (hospital outpatients, England)
- (claim) ref=[10] status=unverified class=evidence pub=2013-12 — SMS reminders vs none: attendance 67.8% to 78.6% (Cochrane)
- (claim) ref=[13] status=unverified class=features pub=2026-11 — SimplePractice offers cancelled slots to the waitlist automatically (vendor page)
- (source) 33 sources cited; primary pages from Meta, CFP, ANS, Supabase, Vercel; vendor pages for competitor features.
- (event) Citation check: markers and appendix consistent. Semantic check done by the coordinator only (no fresh-context verifier): fixed one mismatched source for the outcome-scales claim and six overstated passages.
- (event) Not run, to keep the run without extra agents: independent verifier, red team, HTML briefing, bmad-review doc standards.
- (event) Run complete. Per-round digests were not written to disk (method deviation); sources and claims are recorded in the report and this ledger.
