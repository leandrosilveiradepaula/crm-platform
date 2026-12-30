- source_plan: `_bmad-output/plan-receipt-conference.md`
  summary: Hard-deleting a lead leaves private files (referrals, proofs without a charge) in storage.
  evidence: `deleteLead` removes the row only; the rows cascade and no code removes the objects. LGPD erasure does remove them.
