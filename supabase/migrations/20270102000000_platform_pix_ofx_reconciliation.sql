-- Private OFX statement imports for clinic Pix reconciliation.
-- Bank connectivity and credential storage are intentionally out of scope.

CREATE TABLE public.pix_bank_accounts (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL,
    institution text NOT NULL CHECK (char_length(btrim(institution)) BETWEEN 1 AND 80),
    account_label text NOT NULL CHECK (char_length(btrim(account_label)) BETWEEN 1 AND 80),
    is_active boolean NOT NULL DEFAULT true,
    created_by uuid NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    updated_by uuid NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT pix_bank_accounts_id_org_unique UNIQUE (id, organization_id),
    CONSTRAINT pix_bank_accounts_creator_fkey FOREIGN KEY (created_by, organization_id)
        REFERENCES public.profiles (id, organization_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT pix_bank_accounts_updater_fkey FOREIGN KEY (updated_by, organization_id)
        REFERENCES public.profiles (id, organization_id) ON DELETE RESTRICT ON UPDATE CASCADE
);

CREATE UNIQUE INDEX pix_bank_accounts_org_label_unique
    ON public.pix_bank_accounts (organization_id, lower(institution), lower(account_label));
CREATE INDEX pix_bank_accounts_org_active
    ON public.pix_bank_accounts (organization_id, is_active, institution, account_label);

ALTER TABLE public.pix_bank_accounts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.pix_bank_accounts FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE ON TABLE public.pix_bank_accounts TO service_role;

CREATE TABLE public.pix_bank_statement_imports (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL,
    bank_account_id uuid NOT NULL,
    original_filename text NOT NULL CHECK (char_length(original_filename) BETWEEN 1 AND 160),
    storage_path text NOT NULL,
    sha256 text NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
    file_size bigint NOT NULL CHECK (file_size BETWEEN 1 AND 2097152),
    currency text NOT NULL CHECK (currency = 'BRL'),
    statement_start_on date,
    statement_end_on date,
    transaction_count integer NOT NULL CHECK (transaction_count BETWEEN 0 AND 500),
    credit_count integer NOT NULL CHECK (credit_count BETWEEN 0 AND 500),
    ignored_count integer NOT NULL CHECK (ignored_count BETWEEN 0 AND 500),
    invalid_count integer NOT NULL CHECK (invalid_count BETWEEN 0 AND 500),
    imported_by uuid NOT NULL,
    imported_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT pix_bank_statement_imports_period_check CHECK (
        statement_start_on IS NULL OR statement_end_on IS NULL OR statement_start_on <= statement_end_on
    ),
    CONSTRAINT pix_bank_statement_imports_counts_check CHECK (credit_count + ignored_count + invalid_count = transaction_count),
    CONSTRAINT pix_bank_statement_imports_path_check CHECK (
        storage_path = organization_id::text || '/' || id::text || '.ofx'
    ),
    CONSTRAINT pix_bank_statement_imports_id_org_unique UNIQUE (id, organization_id),
    CONSTRAINT pix_bank_statement_imports_id_account_org_unique UNIQUE (id, bank_account_id, organization_id),
    CONSTRAINT pix_bank_statement_imports_account_fkey FOREIGN KEY (bank_account_id, organization_id)
        REFERENCES public.pix_bank_accounts (id, organization_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT pix_bank_statement_imports_actor_fkey FOREIGN KEY (imported_by, organization_id)
        REFERENCES public.profiles (id, organization_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT pix_bank_statement_imports_filename_check CHECK (
        position('/' in original_filename) = 0 AND position(chr(92) in original_filename) = 0
        AND original_filename !~ '[[:cntrl:]]'
    )
);

CREATE UNIQUE INDEX pix_bank_statement_imports_hash_unique
    ON public.pix_bank_statement_imports (organization_id, bank_account_id, sha256);
CREATE INDEX pix_bank_statement_imports_org_imported
    ON public.pix_bank_statement_imports (organization_id, imported_at DESC, id DESC);
CREATE INDEX pix_bank_statement_imports_org_period
    ON public.pix_bank_statement_imports (organization_id, statement_start_on, statement_end_on);

ALTER TABLE public.pix_bank_statement_imports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.pix_bank_statement_imports FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, DELETE ON TABLE public.pix_bank_statement_imports TO service_role;

CREATE TABLE public.pix_bank_statement_transactions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL,
    bank_account_id uuid NOT NULL,
    statement_import_id uuid NOT NULL,
    transaction_key text NOT NULL CHECK (transaction_key ~ '^[a-f0-9]{64}$'),
    ofx_transaction_id text CHECK (ofx_transaction_id IS NULL OR char_length(ofx_transaction_id) BETWEEN 1 AND 200),
    amount_cents numeric NOT NULL CHECK (amount_cents BETWEEN 1 AND 50000000000 AND amount_cents = trunc(amount_cents)),
    posted_on date NOT NULL,
    transaction_type text NOT NULL CHECK (char_length(transaction_type) BETWEEN 1 AND 40),
    bank_reference text NOT NULL DEFAULT '' CHECK (char_length(bank_reference) <= 500),
    matched_charge_id uuid,
    confirmed_by uuid,
    confirmed_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT pix_bank_statement_transactions_match_check CHECK (
        (matched_charge_id IS NULL AND confirmed_by IS NULL AND confirmed_at IS NULL)
        OR (matched_charge_id IS NOT NULL AND confirmed_by IS NOT NULL AND confirmed_at IS NOT NULL)
    ),
    CONSTRAINT pix_bank_statement_transactions_import_fkey FOREIGN KEY (statement_import_id, bank_account_id, organization_id)
        REFERENCES public.pix_bank_statement_imports (id, bank_account_id, organization_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT pix_bank_statement_transactions_charge_fkey FOREIGN KEY (matched_charge_id, organization_id)
        REFERENCES public.monthly_billing_charges (id, organization_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT pix_bank_statement_transactions_actor_fkey FOREIGN KEY (confirmed_by, organization_id)
        REFERENCES public.profiles (id, organization_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT pix_bank_statement_transactions_import_key_unique UNIQUE (statement_import_id, transaction_key)
);

CREATE UNIQUE INDEX pix_bank_statement_transactions_one_charge
    ON public.pix_bank_statement_transactions (organization_id, matched_charge_id)
    WHERE matched_charge_id IS NOT NULL;
CREATE INDEX pix_bank_statement_transactions_org_date
    ON public.pix_bank_statement_transactions (organization_id, posted_on DESC, id DESC);
CREATE INDEX pix_bank_statement_transactions_import
    ON public.pix_bank_statement_transactions (organization_id, statement_import_id, posted_on, id);

ALTER TABLE public.pix_bank_statement_transactions ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.pix_bank_statement_transactions FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT, UPDATE, DELETE ON TABLE public.pix_bank_statement_transactions TO service_role;

COMMENT ON TABLE public.pix_bank_accounts IS
    'Organization-scoped labels for bank accounts used to reconcile manually imported OFX statements; contains no bank API credentials.';
COMMENT ON TABLE public.pix_bank_statement_imports IS
    'Private, full OFX files and import metadata. Only server-side Finance/Admin code reads the bucket and rows.';
COMMENT ON TABLE public.pix_bank_statement_transactions IS
    'Parsed positive credits from private OFX imports. A match is only a suggestion until an authorized Finance/Admin user confirms the full bank credit.';

-- Private bucket, service-role access only. The app validates OFX bytes and
-- the BRL currency on the server before inserting any parsed transaction.
DO $$
BEGIN
    IF to_regclass('storage.buckets') IS NOT NULL THEN
        INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
        VALUES ('pix-bank-statements', 'pix-bank-statements', false, 2097152, ARRAY['application/octet-stream'])
        ON CONFLICT (id) DO UPDATE SET
            public = false,
            file_size_limit = 2097152,
            allowed_mime_types = ARRAY['application/octet-stream'];
    END IF;
END $$;

CREATE OR REPLACE FUNCTION public.confirm_monthly_billing_pix_charge_from_ofx(
    p_organization_id uuid,
    p_charge_id uuid,
    p_transaction_id uuid,
    p_confirmed_by uuid
) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    charge public.monthly_billing_charges%ROWTYPE;
    statement_transaction public.pix_bank_statement_transactions%ROWTYPE;
    v_confirmed_at timestamptz := clock_timestamp();
BEGIN
    IF p_organization_id IS NULL OR p_charge_id IS NULL OR p_transaction_id IS NULL OR p_confirmed_by IS NULL THEN
        RAISE EXCEPTION 'INVALID_OFX_PIX_CONFIRMATION';
    END IF;

    SELECT * INTO statement_transaction
    FROM public.pix_bank_statement_transactions t
    WHERE t.id = p_transaction_id AND t.organization_id = p_organization_id
    FOR UPDATE;
    IF NOT FOUND OR statement_transaction.matched_charge_id IS NOT NULL THEN
        RAISE EXCEPTION 'OFX_PIX_TRANSACTION_ALREADY_MATCHED_OR_MISSING';
    END IF;

    SELECT * INTO charge
    FROM public.monthly_billing_charges c
    WHERE c.id = p_charge_id AND c.organization_id = p_organization_id AND c.status = 'open'
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'MONTHLY_BILLING_PIX_NOT_OPEN'; END IF;
    IF statement_transaction.amount_cents <> charge.amount_cents THEN
        RAISE EXCEPTION 'OFX_PIX_AMOUNT_MISMATCH';
    END IF;
    IF EXISTS (
        SELECT 1 FROM public.pix_bank_statement_transactions t
        WHERE t.organization_id = p_organization_id AND t.matched_charge_id = p_charge_id
    ) THEN RAISE EXCEPTION 'OFX_PIX_CHARGE_ALREADY_MATCHED'; END IF;

    -- Reuses the existing locked, item-level payment confirmation so appointment
    -- settlement checks stay identical for manual and OFX confirmations.
    PERFORM public.confirm_monthly_billing_pix_charge(p_organization_id, p_charge_id, p_confirmed_by);

    UPDATE public.pix_bank_statement_transactions
    SET matched_charge_id = p_charge_id, confirmed_by = p_confirmed_by, confirmed_at = v_confirmed_at
    WHERE id = p_transaction_id AND organization_id = p_organization_id AND matched_charge_id IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'OFX_PIX_TRANSACTION_ALREADY_MATCHED_OR_MISSING'; END IF;
    RETURN true;
END;
$$;

REVOKE ALL ON FUNCTION public.confirm_monthly_billing_pix_charge_from_ofx(uuid, uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_monthly_billing_pix_charge_from_ofx(uuid, uuid, uuid, uuid) TO service_role;
