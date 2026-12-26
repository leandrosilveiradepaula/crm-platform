-- Professional payouts: configurable dates.
--  * one payout per professional, month AND coverage (private sessions and health-plan sessions close on their own day),
--  * the date the invoice is due, the expected payment date and the reminders sent while the invoice is missing.
BEGIN;

ALTER TABLE public.professional_payouts
    ADD COLUMN coverage text NOT NULL DEFAULT 'particular' CHECK (coverage IN ('particular', 'plan')),
    ADD COLUMN invoice_due_on date,
    ADD COLUMN expected_pay_on date,
    ADD COLUMN last_reminder_at timestamptz,
    ADD COLUMN reminders_count smallint NOT NULL DEFAULT 0 CHECK (reminders_count BETWEEN 0 AND 10);
ALTER TABLE public.professional_payouts ALTER COLUMN coverage DROP DEFAULT;

ALTER TABLE public.professional_payouts DROP CONSTRAINT professional_payouts_period_unique;
ALTER TABLE public.professional_payouts
    ADD CONSTRAINT professional_payouts_period_unique UNIQUE (organization_id, professional_id, period_start, coverage);

COMMIT;
