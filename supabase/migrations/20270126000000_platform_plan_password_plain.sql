-- The health plan password is kept as plain text (owner decision, 24/12/2026): the column is renamed accordingly.
-- Still server-only (RLS on, no browser access) and shown only by an explicit, audited action.
BEGIN;
ALTER TABLE public.patient_health_plans RENAME COLUMN password_sealed TO plan_password;
COMMIT;
