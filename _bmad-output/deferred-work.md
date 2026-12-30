- source_plan: `_bmad-output/plan-receipt-conference.md`
  summary: Hard-deleting a lead leaves private files (referrals, proofs without a charge) in storage.
  evidence: `deleteLead` removes the row only; the rows cascade and no code removes the objects. LGPD erasure does remove them.
- source_plan: `_bmad-output/plan-whatsapp-username-consent-teleconsult.md`
  summary: The DMED CSV does not export the birth date of a patient without CPF, although the record now stores it.
  evidence: `DmedContent` says so on screen; the CSV columns have no birth date.
