-- Persist patient authorization for automated monthly Pix WhatsApp notices,
-- tied to the exact phone number that was authorized.
ALTER TABLE public.patient_monthly_due_preferences
    ADD COLUMN whatsapp_billing_opt_in boolean NOT NULL DEFAULT false,
    ADD COLUMN whatsapp_billing_opt_in_phone text,
    ADD COLUMN whatsapp_billing_consent_updated_at timestamptz,
    ADD COLUMN whatsapp_billing_consent_updated_by uuid REFERENCES public.profiles(id) ON DELETE RESTRICT,
    ADD CONSTRAINT patient_monthly_whatsapp_consent_state_check CHECK (
        (whatsapp_billing_opt_in
            AND whatsapp_billing_opt_in_phone ~ '^[0-9]{10,20}$'
            AND whatsapp_billing_consent_updated_at IS NOT NULL
            AND whatsapp_billing_consent_updated_by IS NOT NULL)
        OR (NOT whatsapp_billing_opt_in
            AND whatsapp_billing_opt_in_phone IS NULL
            AND ((whatsapp_billing_consent_updated_at IS NULL AND whatsapp_billing_consent_updated_by IS NULL)
                OR (whatsapp_billing_consent_updated_at IS NOT NULL AND whatsapp_billing_consent_updated_by IS NOT NULL)))
    );

-- Existing and manually created charges are never silently enrolled in the
-- automatic sender. Only a fresh, opted-in automatic charge can be queued.
ALTER TABLE public.monthly_billing_charges
    ADD COLUMN whatsapp_notification_status text NOT NULL DEFAULT 'not_queued'
        CHECK (whatsapp_notification_status IN (
            'not_queued', 'pending', 'sending', 'sent_automatic', 'sent_manual', 'needs_review', 'suppressed'
        )),
    ADD COLUMN whatsapp_notification_attempted_at timestamptz,
    ADD COLUMN whatsapp_notification_sent_at timestamptz,
    ADD COLUMN whatsapp_notification_message_id text
        CHECK (whatsapp_notification_message_id IS NULL OR char_length(whatsapp_notification_message_id) BETWEEN 1 AND 200),
    ADD COLUMN whatsapp_notification_detail text
        CHECK (whatsapp_notification_detail IS NULL OR char_length(whatsapp_notification_detail) BETWEEN 1 AND 80),
    ADD CONSTRAINT monthly_billing_whatsapp_sent_state_check CHECK (
        (whatsapp_notification_status IN ('sent_automatic', 'sent_manual')
            AND whatsapp_notification_sent_at IS NOT NULL
            AND whatsapp_notification_message_id IS NOT NULL)
        OR (whatsapp_notification_status NOT IN ('sent_automatic', 'sent_manual')
            AND whatsapp_notification_sent_at IS NULL
            AND whatsapp_notification_message_id IS NULL)
    );

CREATE INDEX monthly_billing_charges_whatsapp_queue
    ON public.monthly_billing_charges (organization_id, created_at, id)
    WHERE status = 'open' AND created_via = 'automatic'
        AND whatsapp_notification_status IN ('not_queued', 'pending');
