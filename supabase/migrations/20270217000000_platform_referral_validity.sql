-- Validity and quantity of a medical referral (encaminhamento) of a health-plan patient.
-- Until now a referral never expired and its number of authorized sessions was not recorded. Both are optional:
-- many referrals state neither. With them, the plan rules can ask the Recepção for a new referral when it
-- expired or when the authorized sessions were used.
--  * valid_until: last day the referral covers (a session on that day is still covered).
--  * sessions_authorized: how many plan sessions the referral authorizes, counted from its date.
-- Additive: existing rows keep both empty (no expiry, no quantity), so nothing changes for them.
BEGIN;

ALTER TABLE public.patient_referrals
    ADD COLUMN valid_until date,
    ADD COLUMN sessions_authorized integer CHECK (sessions_authorized IS NULL OR sessions_authorized BETWEEN 1 AND 500),
    ADD CONSTRAINT patient_referrals_validity_check CHECK (valid_until IS NULL OR issued_on IS NULL OR valid_until >= issued_on);

COMMIT;
