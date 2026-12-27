# Brief

Repository: crm-platform (working directory). Commit: 63b259f5fcb5f29a76a82477cf5b223e3767ccfb (short 63b259f), branch main.
File budget per question: 15. Validation: normal. Read through git at the commit only.
Left out of every search: _bmad/, _bmad-output/, docs/codex/, docs/handoff/, any plan, spec, story or ticket folder.

## Questions

1. (how) How does the agenda offer and book a time: which checks decide the free times, the rooms, the places and their hours, the notice, and the turns among professionals for a patient with no session? (src/config/scheduling.ts, src/services/SchedulingService.ts)
2. (how) How does a WhatsApp conversation reach the assistant, which tools it can run (scheduling, triage flow, cancellation), and which checks stop it?
3. (how) How are the records of a patient kept and read: patient sheet, session notes and who may read them, the financial guardian, and what deletion or data export does?
4. (how) How is a charge created and settled: Pix with TxID, bank statement (OFX) matching, partial payment, refund, and what is written to the audit log?
5. (how) How does the monthly payout of a professional get calculated, closed and paid, including percent per service and place, closing day and invoice reminders?
6. (how) How are health plans, pending items and plan billing represented and checked?
7. (how) How are roles and permissions enforced on server actions and pages, how is each row tied to an organization, and which database policies or functions guard the data?
8. (how) How are the tests and the database migrations organized, and what do they cover?
