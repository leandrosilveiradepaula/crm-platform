-- Persisted OFX credits for monthly Pix reconciliation.
--
-- Only positive credits are stored. The OFX file itself and its debits are never
-- persisted: there is no bucket, storage path or download. Bank connectivity
-- and bank credentials are out of scope.
--
-- One bank credit must never settle two charges, also across overlapping
-- exports and concurrent requests. The rules live in
-- pix_ofx_credit_block_reason() and are documented in
-- docs/verticals/CLINIC_PIX_OFX.md.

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
    ON public.pix_bank_accounts (organization_id, lower(btrim(institution)), lower(btrim(account_label)));

ALTER TABLE public.pix_bank_accounts ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.pix_bank_accounts FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON TABLE public.pix_bank_accounts TO service_role;
GRANT UPDATE (is_active, updated_by, updated_at) ON TABLE public.pix_bank_accounts TO service_role;

CREATE TABLE public.pix_bank_statement_imports (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL,
    bank_account_id uuid NOT NULL,
    original_filename text NOT NULL CHECK (
        char_length(original_filename) BETWEEN 1 AND 160
        AND position('/' in original_filename) = 0 AND position(chr(92) in original_filename) = 0
        AND original_filename !~ '[[:cntrl:]]'
    ),
    sha256 text NOT NULL CHECK (sha256 ~ '^[a-f0-9]{64}$'),
    file_size integer NOT NULL CHECK (file_size BETWEEN 1 AND 2097152),
    statement_start_on date,
    statement_end_on date,
    transaction_count integer NOT NULL CHECK (transaction_count BETWEEN 1 AND 500),
    credit_count integer NOT NULL CHECK (credit_count BETWEEN 0 AND 500),
    ignored_count integer NOT NULL CHECK (ignored_count BETWEEN 0 AND 500),
    invalid_count integer NOT NULL CHECK (invalid_count BETWEEN 0 AND 500),
    -- Credits read without FITID because the file repeated it with other data.
    reused_fitid_count integer NOT NULL DEFAULT 0 CHECK (reused_fitid_count BETWEEN 0 AND 500),
    imported_by uuid NOT NULL,
    imported_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT pix_bank_statement_imports_period_check CHECK (
        statement_start_on IS NULL OR statement_end_on IS NULL OR statement_start_on <= statement_end_on
    ),
    CONSTRAINT pix_bank_statement_imports_counts_check CHECK (
        credit_count + ignored_count + invalid_count = transaction_count
    ),
    CONSTRAINT pix_bank_statement_imports_id_account_org_unique UNIQUE (id, bank_account_id, organization_id),
    CONSTRAINT pix_bank_statement_imports_account_fkey FOREIGN KEY (bank_account_id, organization_id)
        REFERENCES public.pix_bank_accounts (id, organization_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT pix_bank_statement_imports_actor_fkey FOREIGN KEY (imported_by, organization_id)
        REFERENCES public.profiles (id, organization_id) ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE UNIQUE INDEX pix_bank_statement_imports_hash_unique
    ON public.pix_bank_statement_imports (organization_id, bank_account_id, sha256);
CREATE INDEX pix_bank_statement_imports_org_hash
    ON public.pix_bank_statement_imports (organization_id, sha256);
CREATE INDEX pix_bank_statement_imports_org_imported
    ON public.pix_bank_statement_imports (organization_id, imported_at DESC, id DESC);

ALTER TABLE public.pix_bank_statement_imports ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.pix_bank_statement_imports FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON TABLE public.pix_bank_statement_imports TO service_role;

CREATE TABLE public.pix_bank_statement_credits (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id uuid NOT NULL,
    bank_account_id uuid NOT NULL,
    -- The first import that brought this credit.
    statement_import_id uuid NOT NULL,
    amount_cents numeric NOT NULL CHECK (amount_cents BETWEEN 1 AND 50000000000 AND amount_cents = trunc(amount_cents)),
    posted_on date NOT NULL,
    transaction_type text NOT NULL CHECK (char_length(transaction_type) BETWEEN 1 AND 40),
    bank_reference text NOT NULL DEFAULT '' CHECK (char_length(bank_reference) <= 500),
    fitid text CHECK (fitid IS NULL OR char_length(fitid) BETWEEN 1 AND 255),
    -- Distinguishes equal-day, equal-amount credits of a file without FITID.
    occurrence integer NOT NULL DEFAULT 1 CHECK (occurrence BETWEEN 1 AND 500),
    -- Most credits with this account, day and amount ever seen in ONE file. No
    -- more than this number of them can be linked to charges.
    same_day_amount_count integer NOT NULL DEFAULT 1 CHECK (same_day_amount_count BETWEEN 1 AND 500),
    matched_charge_id uuid,
    -- 'ofx_confirmation' settled the charge; 'manual_link' only attached the
    -- credit to a charge a person had already confirmed by hand.
    match_kind text CHECK (match_kind IN ('ofx_confirmation', 'manual_link')),
    confirmed_by uuid,
    confirmed_at timestamptz,
    -- Review warnings the person explicitly dismissed when linking.
    acknowledged_reasons text[] NOT NULL DEFAULT '{}',
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    CONSTRAINT pix_bank_statement_credits_match_check CHECK (
        (matched_charge_id IS NULL AND match_kind IS NULL AND confirmed_by IS NULL AND confirmed_at IS NULL)
        OR (matched_charge_id IS NOT NULL AND match_kind IS NOT NULL AND confirmed_by IS NOT NULL AND confirmed_at IS NOT NULL)
    ),
    CONSTRAINT pix_bank_statement_credits_id_account_org_unique UNIQUE (id, bank_account_id, organization_id),
    CONSTRAINT pix_bank_statement_credits_import_fkey FOREIGN KEY (statement_import_id, bank_account_id, organization_id)
        REFERENCES public.pix_bank_statement_imports (id, bank_account_id, organization_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT pix_bank_statement_credits_charge_fkey FOREIGN KEY (matched_charge_id, organization_id)
        REFERENCES public.monthly_billing_charges (id, organization_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT pix_bank_statement_credits_actor_fkey FOREIGN KEY (confirmed_by, organization_id)
        REFERENCES public.profiles (id, organization_id) ON DELETE RESTRICT ON UPDATE CASCADE
);
-- Identity of a bank credit inside one account. MEMO/NAME are deliberately not
-- part of it, so a re-export with different texts does not create a new credit.
CREATE UNIQUE INDEX pix_bank_statement_credits_identity
    ON public.pix_bank_statement_credits
    (organization_id, bank_account_id, posted_on, amount_cents, (COALESCE(fitid, '')), occurrence);
CREATE UNIQUE INDEX pix_bank_statement_credits_one_charge
    ON public.pix_bank_statement_credits (organization_id, matched_charge_id)
    WHERE matched_charge_id IS NOT NULL;
CREATE INDEX pix_bank_statement_credits_org_date
    ON public.pix_bank_statement_credits (organization_id, posted_on, amount_cents);
CREATE INDEX pix_bank_statement_credits_fitid
    ON public.pix_bank_statement_credits (organization_id, bank_account_id, fitid, amount_cents)
    WHERE matched_charge_id IS NOT NULL;

ALTER TABLE public.pix_bank_statement_credits ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.pix_bank_statement_credits FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON TABLE public.pix_bank_statement_credits TO service_role;
GRANT UPDATE (same_day_amount_count, matched_charge_id, match_kind, confirmed_by, confirmed_at, acknowledged_reasons)
    ON TABLE public.pix_bank_statement_credits TO service_role;

-- Which imported files showed each credit: two credits that appeared in the
-- same file are certainly two different bank entries.
CREATE TABLE public.pix_bank_statement_sightings (
    organization_id uuid NOT NULL,
    bank_account_id uuid NOT NULL,
    statement_import_id uuid NOT NULL,
    credit_id uuid NOT NULL,
    PRIMARY KEY (statement_import_id, credit_id),
    CONSTRAINT pix_bank_statement_sightings_import_fkey FOREIGN KEY (statement_import_id, bank_account_id, organization_id)
        REFERENCES public.pix_bank_statement_imports (id, bank_account_id, organization_id) ON DELETE RESTRICT ON UPDATE CASCADE,
    CONSTRAINT pix_bank_statement_sightings_credit_fkey FOREIGN KEY (credit_id, bank_account_id, organization_id)
        REFERENCES public.pix_bank_statement_credits (id, bank_account_id, organization_id) ON DELETE RESTRICT ON UPDATE CASCADE
);
CREATE INDEX pix_bank_statement_sightings_credit ON public.pix_bank_statement_sightings (credit_id);
ALTER TABLE public.pix_bank_statement_sightings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON TABLE public.pix_bank_statement_sightings FROM PUBLIC, anon, authenticated, service_role;
GRANT SELECT, INSERT ON TABLE public.pix_bank_statement_sightings TO service_role;

COMMENT ON TABLE public.pix_bank_accounts IS
    'Organization-scoped labels of bank accounts whose OFX statements are imported; no bank credentials.';
COMMENT ON TABLE public.pix_bank_statement_imports IS
    'Metadata of imported OFX statements. The file itself is not stored.';
COMMENT ON TABLE public.pix_bank_statement_credits IS
    'Positive credits read from OFX imports and their audited link to a paid charge. Debits are not stored.';

-- A recorded credit -> charge link is an audit fact: it only points at a paid
-- charge of the same amount and cannot be moved or undone. The per-day limit
-- never goes down.
CREATE FUNCTION public.guard_pix_bank_statement_credit_match() RETURNS trigger
LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
BEGIN
    IF TG_OP = 'UPDATE' THEN
        IF OLD.matched_charge_id IS NOT NULL
            AND (NEW.matched_charge_id IS DISTINCT FROM OLD.matched_charge_id
                OR NEW.match_kind IS DISTINCT FROM OLD.match_kind
                OR NEW.confirmed_by IS DISTINCT FROM OLD.confirmed_by
                OR NEW.confirmed_at IS DISTINCT FROM OLD.confirmed_at
                OR NEW.acknowledged_reasons IS DISTINCT FROM OLD.acknowledged_reasons) THEN
            RAISE EXCEPTION 'PIX_OFX_MATCH_IMMUTABLE';
        END IF;
        IF NEW.same_day_amount_count < OLD.same_day_amount_count THEN
            RAISE EXCEPTION 'PIX_OFX_LIMIT_CANNOT_DECREASE';
        END IF;
        IF OLD.matched_charge_id IS NOT NULL THEN RETURN NEW; END IF;
    END IF;
    IF NEW.matched_charge_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM public.monthly_billing_charges m
        WHERE m.id = NEW.matched_charge_id AND m.organization_id = NEW.organization_id
            AND m.status = 'paid' AND m.amount_cents = NEW.amount_cents
    ) THEN RAISE EXCEPTION 'PIX_OFX_CHARGE_NOT_PAID'; END IF;
    RETURN NEW;
END;
$$;
CREATE TRIGGER pix_bank_statement_credit_match_guard
    BEFORE INSERT OR UPDATE ON public.pix_bank_statement_credits
    FOR EACH ROW EXECUTE FUNCTION public.guard_pix_bank_statement_credit_match();
REVOKE ALL ON FUNCTION public.guard_pix_bank_statement_credit_match() FROM PUBLIC, anon, authenticated, service_role;

-- Calendar days of the rules below follow the organization's configured time
-- zone (app_settings 'scheduling'), America/Sao_Paulo when absent or invalid.
CREATE FUNCTION public.pix_ofx_time_zone(p_organization_id uuid) RETURNS text
LANGUAGE plpgsql STABLE SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    configured text;
BEGIN
    SELECT s.value ->> 'timeZone' INTO configured FROM public.app_settings s
    WHERE s.organization_id = p_organization_id AND s.key = 'scheduling';
    IF configured IS NOT NULL THEN
        BEGIN
            PERFORM now() AT TIME ZONE configured;
            RETURN configured;
        EXCEPTION WHEN invalid_parameter_value THEN NULL;
        END;
    END IF;
    RETURN 'America/Sao_Paulo';
END;
$$;
REVOKE ALL ON FUNCTION public.pix_ofx_time_zone(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pix_ofx_time_zone(uuid) TO service_role;

-- Looks up paid charges by amount for the manual-payment warning.
CREATE INDEX monthly_billing_charges_paid_amount
    ON public.monthly_billing_charges (organization_id, amount_cents, paid_at) WHERE status = 'paid';

-- Why a credit cannot be linked to a charge; NULL means it can. Used both by the
-- listing shown to finance and by the confirmation itself.
CREATE FUNCTION public.pix_ofx_credit_block_reason(p_organization_id uuid, p_credit_id uuid)
RETURNS text LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
    SELECT CASE
        WHEN c.matched_charge_id IS NOT NULL THEN 'matched'
        WHEN NOT EXISTS (
            SELECT 1 FROM public.pix_bank_accounts a
            WHERE a.id = c.bank_account_id AND a.organization_id = c.organization_id AND a.is_active
        ) THEN 'account_inactive'
        -- Same FITID and amount a few days apart: the bank may have moved the
        -- posting date (or reused the FITID). A person has to decide.
        WHEN c.fitid IS NOT NULL AND EXISTS (
            SELECT 1 FROM public.pix_bank_statement_credits o
            WHERE o.organization_id = c.organization_id AND o.bank_account_id = c.bank_account_id
                AND o.matched_charge_id IS NOT NULL AND o.fitid = c.fitid AND o.amount_cents = c.amount_cents
                AND o.posted_on BETWEEN c.posted_on - 7 AND c.posted_on + 7
        ) THEN 'same_fitid'
        -- The same credit imported into a second account registered by mistake.
        WHEN EXISTS (
            SELECT 1 FROM public.pix_bank_statement_credits o
            WHERE o.organization_id = c.organization_id AND o.bank_account_id <> c.bank_account_id
                AND o.matched_charge_id IS NOT NULL AND o.posted_on = c.posted_on AND o.amount_cents = c.amount_cents
                AND (o.fitid = c.fitid
                    OR ((o.fitid IS NULL OR c.fitid IS NULL) AND c.bank_reference <> '' AND o.bank_reference = c.bank_reference))
        ) THEN 'other_account'
        -- A regenerated or missing FITID cannot create more payable credits than
        -- one statement ever showed for this account, day and amount.
        WHEN (
            SELECT count(*) FILTER (WHERE o.matched_charge_id IS NOT NULL) >= max(o.same_day_amount_count)
            FROM public.pix_bank_statement_credits o
            WHERE o.organization_id = c.organization_id AND o.bank_account_id = c.bank_account_id
                AND o.posted_on = c.posted_on AND o.amount_cents = c.amount_cents
        ) THEN 'day_amount_limit'
    END
    FROM public.pix_bank_statement_credits c
    WHERE c.id = p_credit_id AND c.organization_id = p_organization_id
$$;
REVOKE ALL ON FUNCTION public.pix_ofx_credit_block_reason(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pix_ofx_credit_block_reason(uuid, uuid) TO service_role;

-- Warnings that need an explicit human decision but never lock a credit out.
CREATE FUNCTION public.pix_ofx_credit_review_reasons(p_organization_id uuid, p_credit_id uuid)
RETURNS text[] LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
    SELECT array_remove(ARRAY[
        -- A credit of this amount a few days away is already used and no file
        -- ever showed both: the bank may have moved the date and renamed it.
        CASE WHEN EXISTS (
            SELECT 1 FROM public.pix_bank_statement_credits o
            WHERE o.organization_id = c.organization_id AND o.bank_account_id = c.bank_account_id
                AND o.matched_charge_id IS NOT NULL AND o.amount_cents = c.amount_cents
                AND o.posted_on <> c.posted_on AND o.posted_on BETWEEN c.posted_on - 3 AND c.posted_on + 3
                AND (c.fitid IS NULL OR o.fitid IS DISTINCT FROM c.fitid)
                AND NOT EXISTS (
                    SELECT 1 FROM public.pix_bank_statement_sightings mine
                    JOIN public.pix_bank_statement_sightings theirs USING (statement_import_id)
                    WHERE mine.credit_id = c.id AND theirs.credit_id = o.id
                )
        ) THEN 'possible_shifted_duplicate' END,
        -- A charge of this amount was confirmed by hand and has no credit yet:
        -- this may be the money that paid it, even if it arrived up to 7 days
        -- before the charge was registered.
        CASE WHEN EXISTS (
            SELECT 1 FROM public.monthly_billing_charges m
            WHERE m.organization_id = c.organization_id AND m.status = 'paid' AND m.amount_cents = c.amount_cents
                AND c.posted_on >= (m.created_at AT TIME ZONE zone.name)::date - 7
                AND c.posted_on <= (m.paid_at AT TIME ZONE zone.name)::date + 3
                AND NOT EXISTS (
                    SELECT 1 FROM public.pix_bank_statement_credits l
                    WHERE l.organization_id = m.organization_id AND l.matched_charge_id = m.id
                )
        ) THEN 'possible_manual_payment' END
    ], NULL)
    FROM public.pix_bank_statement_credits c
    CROSS JOIN LATERAL (SELECT public.pix_ofx_time_zone(c.organization_id) AS name) zone
    WHERE c.id = p_credit_id AND c.organization_id = p_organization_id AND c.matched_charge_id IS NULL
$$;
REVOKE ALL ON FUNCTION public.pix_ofx_credit_review_reasons(uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.pix_ofx_credit_review_reasons(uuid, uuid) TO service_role;

-- Registers one statement and its credits in a single transaction. The same
-- file in the same account is a no-op.
CREATE FUNCTION public.import_pix_bank_statement(
    p_organization_id uuid, p_bank_account_id uuid, p_imported_by uuid,
    p_filename text, p_sha256 text, p_file_size integer,
    p_statement_start_on date, p_statement_end_on date,
    p_ignored_count integer, p_invalid_count integer, p_reused_fitid_count integer, p_credits jsonb
) RETURNS jsonb LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    existing public.pix_bank_statement_imports%ROWTYPE;
    new_import_id uuid := pg_catalog.gen_random_uuid();
    v_credit_count integer;
    v_new_count integer;
    v_credits jsonb;
BEGIN
    IF p_organization_id IS NULL OR p_bank_account_id IS NULL OR p_imported_by IS NULL
        OR p_filename IS NULL OR p_sha256 IS NULL OR p_file_size IS NULL
        OR p_ignored_count IS NULL OR p_invalid_count IS NULL OR p_reused_fitid_count IS NULL
        OR p_credits IS NULL OR jsonb_typeof(p_credits) <> 'array' THEN
        RAISE EXCEPTION 'PIX_OFX_INVALID_IMPORT';
    END IF;
    v_credit_count := jsonb_array_length(p_credits);
    IF v_credit_count + p_ignored_count + p_invalid_count NOT BETWEEN 1 AND 500 THEN
        RAISE EXCEPTION 'PIX_OFX_INVALID_IMPORT';
    END IF;

    -- Imports and confirmations of one organization run one at a time.
    PERFORM pg_advisory_xact_lock(hashtextextended('pix_ofx:' || p_organization_id::text, 0));

    PERFORM a.id FROM public.pix_bank_accounts a
    WHERE a.id = p_bank_account_id AND a.organization_id = p_organization_id AND a.is_active;
    IF NOT FOUND THEN RAISE EXCEPTION 'PIX_OFX_ACCOUNT_NOT_AVAILABLE'; END IF;
    PERFORM p.id FROM public.profiles p
    WHERE p.id = p_imported_by AND p.organization_id = p_organization_id AND p.status = 'active';
    IF NOT FOUND THEN RAISE EXCEPTION 'PIX_OFX_ACTOR_NOT_AVAILABLE'; END IF;

    SELECT * INTO existing FROM public.pix_bank_statement_imports i
    WHERE i.organization_id = p_organization_id AND i.bank_account_id = p_bank_account_id AND i.sha256 = p_sha256;
    IF FOUND THEN
        RETURN jsonb_build_object('importId', existing.id, 'duplicate', true,
            'creditCount', existing.credit_count, 'newCreditCount', 0);
    END IF;
    IF EXISTS (
        SELECT 1 FROM public.pix_bank_statement_imports i
        WHERE i.organization_id = p_organization_id AND i.sha256 = p_sha256
    ) THEN RAISE EXCEPTION 'PIX_OFX_FILE_IN_OTHER_ACCOUNT'; END IF;

    INSERT INTO public.pix_bank_statement_imports (
        id, organization_id, bank_account_id, original_filename, sha256, file_size,
        statement_start_on, statement_end_on, transaction_count, credit_count,
        ignored_count, invalid_count, reused_fitid_count, imported_by
    ) VALUES (
        new_import_id, p_organization_id, p_bank_account_id, p_filename, p_sha256, p_file_size,
        p_statement_start_on, p_statement_end_on, v_credit_count + p_ignored_count + p_invalid_count,
        v_credit_count, p_ignored_count, p_invalid_count, p_reused_fitid_count, p_imported_by
    );

    -- Position among equal entries without FITID; 1 for entries that have one.
    SELECT COALESCE(jsonb_agg(numbered.entry), '[]'::jsonb) INTO v_credits
    FROM (
        SELECT item.value || jsonb_build_object('occurrence',
            CASE WHEN NULLIF(item.value ->> 'fitId', '') IS NULL THEN
                row_number() OVER (PARTITION BY (item.value ->> 'postedOn')::date,
                    (item.value ->> 'amountCents')::numeric, NULLIF(item.value ->> 'fitId', '') ORDER BY item.ordinality)
            ELSE 1 END) AS entry
        FROM jsonb_array_elements(p_credits) WITH ORDINALITY AS item(value, ordinality)
    ) numbered;

    INSERT INTO public.pix_bank_statement_credits (
        organization_id, bank_account_id, statement_import_id, amount_cents, posted_on,
        transaction_type, bank_reference, fitid, occurrence
    )
    SELECT p_organization_id, p_bank_account_id, new_import_id,
        (item.value ->> 'amountCents')::numeric, (item.value ->> 'postedOn')::date,
        item.value ->> 'transactionType', COALESCE(item.value ->> 'reference', ''),
        NULLIF(item.value ->> 'fitId', ''), (item.value ->> 'occurrence')::integer
    FROM jsonb_array_elements(v_credits) AS item(value)
    ON CONFLICT DO NOTHING;
    GET DIAGNOSTICS v_new_count = ROW_COUNT;

    -- New and already known credits alike were shown by this file.
    INSERT INTO public.pix_bank_statement_sightings (organization_id, bank_account_id, statement_import_id, credit_id)
    SELECT c.organization_id, c.bank_account_id, new_import_id, c.id
    FROM jsonb_array_elements(v_credits) AS item(value)
    JOIN public.pix_bank_statement_credits c
        ON c.organization_id = p_organization_id AND c.bank_account_id = p_bank_account_id
        AND c.posted_on = (item.value ->> 'postedOn')::date
        AND c.amount_cents = (item.value ->> 'amountCents')::numeric
        AND COALESCE(c.fitid, '') = COALESCE(item.value ->> 'fitId', '')
        AND c.occurrence = (item.value ->> 'occurrence')::integer
    ON CONFLICT DO NOTHING;

    UPDATE public.pix_bank_statement_credits c
    SET same_day_amount_count = seen.total
    FROM (
        SELECT (item.value ->> 'postedOn')::date AS posted_on,
            (item.value ->> 'amountCents')::numeric AS amount_cents,
            (count(DISTINCT NULLIF(item.value ->> 'fitId', ''))
                + count(*) FILTER (WHERE NULLIF(item.value ->> 'fitId', '') IS NULL))::integer AS total
        FROM jsonb_array_elements(p_credits) AS item(value)
        GROUP BY 1, 2
    ) seen
    WHERE c.organization_id = p_organization_id AND c.bank_account_id = p_bank_account_id
        AND c.posted_on = seen.posted_on AND c.amount_cents = seen.amount_cents
        AND c.same_day_amount_count < seen.total;

    RETURN jsonb_build_object('importId', new_import_id, 'duplicate', false,
        'creditCount', v_credit_count, 'newCreditCount', v_new_count);
END;
$$;
REVOKE ALL ON FUNCTION public.import_pix_bank_statement(uuid, uuid, uuid, text, text, integer, date, date, integer, integer, integer, jsonb)
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.import_pix_bank_statement(uuid, uuid, uuid, text, text, integer, date, date, integer, integer, integer, jsonb)
    TO service_role;

CREATE FUNCTION public.list_pix_ofx_credits(p_organization_id uuid, p_from date, p_to date, p_limit integer)
RETURNS TABLE (
    credit_id uuid, account_id uuid, amount_cents numeric, posted_on date, transaction_type text,
    bank_reference text, has_fitid boolean, matched_charge_id uuid, match_kind text, confirmed_at timestamptz,
    block_reason text, review_reasons text[]
) LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
    SELECT c.id, c.bank_account_id, c.amount_cents, c.posted_on, c.transaction_type, c.bank_reference,
        c.fitid IS NOT NULL, c.matched_charge_id, c.match_kind, c.confirmed_at,
        public.pix_ofx_credit_block_reason(c.organization_id, c.id),
        COALESCE(public.pix_ofx_credit_review_reasons(c.organization_id, c.id), '{}')
    FROM public.pix_bank_statement_credits c
    WHERE c.organization_id = p_organization_id AND c.posted_on BETWEEN p_from AND p_to
    ORDER BY c.posted_on DESC, c.id DESC
    LIMIT LEAST(GREATEST(p_limit, 0), 1000)
$$;
REVOKE ALL ON FUNCTION public.list_pix_ofx_credits(uuid, date, date, integer) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.list_pix_ofx_credits(uuid, date, date, integer) TO service_role;

-- Which of these charges already have a credit linked to them.
CREATE FUNCTION public.linked_pix_ofx_charges(p_organization_id uuid, p_charge_ids uuid[])
RETURNS uuid[] LANGUAGE sql STABLE SECURITY INVOKER SET search_path = '' AS $$
    SELECT COALESCE(array_agg(c.matched_charge_id), '{}')
    FROM public.pix_bank_statement_credits c
    WHERE c.organization_id = p_organization_id AND c.matched_charge_id = ANY(p_charge_ids)
$$;
REVOKE ALL ON FUNCTION public.linked_pix_ofx_charges(uuid, uuid[]) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.linked_pix_ofx_charges(uuid, uuid[]) TO service_role;

-- Links one credit to one open charge and settles it in the same transaction.
CREATE FUNCTION public.confirm_monthly_billing_pix_charge_from_ofx(
    p_organization_id uuid, p_charge_id uuid, p_credit_id uuid, p_confirmed_by uuid,
    p_acknowledged_reasons text[] DEFAULT '{}'
) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    credit public.pix_bank_statement_credits%ROWTYPE;
    charge public.monthly_billing_charges%ROWTYPE;
    block_reason text;
    review_reasons text[];
    time_zone text;
BEGIN
    IF p_organization_id IS NULL OR p_charge_id IS NULL OR p_credit_id IS NULL OR p_confirmed_by IS NULL THEN
        RAISE EXCEPTION 'INVALID_PIX_OFX_CONFIRMATION';
    END IF;

    PERFORM pg_advisory_xact_lock(hashtextextended('pix_ofx:' || p_organization_id::text, 0));

    PERFORM p.id FROM public.profiles p
    WHERE p.id = p_confirmed_by AND p.organization_id = p_organization_id AND p.status = 'active';
    IF NOT FOUND THEN RAISE EXCEPTION 'PIX_OFX_ACTOR_NOT_AVAILABLE'; END IF;

    SELECT * INTO credit FROM public.pix_bank_statement_credits c
    WHERE c.id = p_credit_id AND c.organization_id = p_organization_id
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'PIX_OFX_CREDIT_NOT_FOUND'; END IF;
    block_reason := public.pix_ofx_credit_block_reason(p_organization_id, p_credit_id);
    IF block_reason IS NOT NULL THEN
        RAISE EXCEPTION 'PIX_OFX_CREDIT_BLOCKED:%', block_reason;
    END IF;
    review_reasons := public.pix_ofx_credit_review_reasons(p_organization_id, p_credit_id);
    IF NOT review_reasons <@ COALESCE(p_acknowledged_reasons, '{}') THEN
        RAISE EXCEPTION 'PIX_OFX_REVIEW_REQUIRED';
    END IF;

    SELECT * INTO charge FROM public.monthly_billing_charges c
    WHERE c.id = p_charge_id AND c.organization_id = p_organization_id AND c.status = 'open'
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'MONTHLY_BILLING_PIX_NOT_OPEN'; END IF;
    IF credit.amount_cents <> charge.amount_cents THEN RAISE EXCEPTION 'PIX_OFX_AMOUNT_MISMATCH'; END IF;
    time_zone := public.pix_ofx_time_zone(p_organization_id);
    IF credit.posted_on < (charge.created_at AT TIME ZONE time_zone)::date THEN
        RAISE EXCEPTION 'PIX_OFX_CREDIT_BEFORE_CHARGE';
    END IF;

    -- Same item-level settlement checks as the manual confirmation.
    PERFORM public.confirm_monthly_billing_pix_charge(p_organization_id, p_charge_id, p_confirmed_by);

    UPDATE public.pix_bank_statement_credits c
    SET matched_charge_id = p_charge_id, match_kind = 'ofx_confirmation', confirmed_by = p_confirmed_by,
        confirmed_at = clock_timestamp(), acknowledged_reasons = review_reasons
    WHERE c.id = p_credit_id AND c.organization_id = p_organization_id AND c.matched_charge_id IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'PIX_OFX_CREDIT_BLOCKED:matched'; END IF;
    RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.confirm_monthly_billing_pix_charge_from_ofx(uuid, uuid, uuid, uuid, text[])
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_monthly_billing_pix_charge_from_ofx(uuid, uuid, uuid, uuid, text[]) TO service_role;

-- Attaches a credit to a charge that was already confirmed by hand, consuming
-- the credit. Nothing is settled again: the charge is not modified.
CREATE FUNCTION public.link_pix_ofx_credit_to_paid_charge(
    p_organization_id uuid, p_charge_id uuid, p_credit_id uuid, p_linked_by uuid,
    p_acknowledged_reasons text[] DEFAULT '{}'
) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    credit public.pix_bank_statement_credits%ROWTYPE;
    charge public.monthly_billing_charges%ROWTYPE;
    block_reason text;
    review_reasons text[];
    time_zone text;
BEGIN
    IF p_organization_id IS NULL OR p_charge_id IS NULL OR p_credit_id IS NULL OR p_linked_by IS NULL THEN
        RAISE EXCEPTION 'INVALID_PIX_OFX_CONFIRMATION';
    END IF;

    PERFORM pg_advisory_xact_lock(hashtextextended('pix_ofx:' || p_organization_id::text, 0));

    PERFORM p.id FROM public.profiles p
    WHERE p.id = p_linked_by AND p.organization_id = p_organization_id AND p.status = 'active';
    IF NOT FOUND THEN RAISE EXCEPTION 'PIX_OFX_ACTOR_NOT_AVAILABLE'; END IF;

    SELECT * INTO credit FROM public.pix_bank_statement_credits c
    WHERE c.id = p_credit_id AND c.organization_id = p_organization_id
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'PIX_OFX_CREDIT_NOT_FOUND'; END IF;
    block_reason := public.pix_ofx_credit_block_reason(p_organization_id, p_credit_id);
    -- A reused FITID is either the same bank entry on another date or a recycled
    -- identifier. Linking settles nothing, so a person decides; settling stays blocked.
    IF block_reason = 'same_fitid' THEN
        review_reasons := ARRAY['same_fitid'];
    ELSIF block_reason IS NOT NULL THEN
        RAISE EXCEPTION 'PIX_OFX_CREDIT_BLOCKED:%', block_reason;
    ELSE
        review_reasons := '{}';
    END IF;
    -- Linking to a hand-confirmed charge is what that warning asks for.
    review_reasons := review_reasons || COALESCE(array_remove(
        public.pix_ofx_credit_review_reasons(p_organization_id, p_credit_id), 'possible_manual_payment'), '{}');
    IF NOT review_reasons <@ COALESCE(p_acknowledged_reasons, '{}') THEN
        RAISE EXCEPTION 'PIX_OFX_REVIEW_REQUIRED';
    END IF;

    SELECT * INTO charge FROM public.monthly_billing_charges c
    WHERE c.id = p_charge_id AND c.organization_id = p_organization_id AND c.status = 'paid'
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'PIX_OFX_CHARGE_NOT_PAID'; END IF;
    IF EXISTS (
        SELECT 1 FROM public.pix_bank_statement_credits c
        WHERE c.organization_id = p_organization_id AND c.matched_charge_id = p_charge_id
    ) THEN RAISE EXCEPTION 'PIX_OFX_CHARGE_ALREADY_LINKED'; END IF;
    IF credit.amount_cents <> charge.amount_cents THEN RAISE EXCEPTION 'PIX_OFX_AMOUNT_MISMATCH'; END IF;
    -- Nothing is settled here, so money received shortly before the charge was
    -- registered may be linked to it.
    time_zone := public.pix_ofx_time_zone(p_organization_id);
    IF credit.posted_on < (charge.created_at AT TIME ZONE time_zone)::date - 7 THEN
        RAISE EXCEPTION 'PIX_OFX_CREDIT_BEFORE_CHARGE';
    END IF;
    -- Same window as the warning: up to 3 days after the manual confirmation.
    IF charge.paid_at IS NULL OR credit.posted_on > (charge.paid_at AT TIME ZONE time_zone)::date + 3 THEN
        RAISE EXCEPTION 'PIX_OFX_CREDIT_AFTER_PAYMENT';
    END IF;

    UPDATE public.pix_bank_statement_credits c
    SET matched_charge_id = p_charge_id, match_kind = 'manual_link', confirmed_by = p_linked_by,
        confirmed_at = clock_timestamp(), acknowledged_reasons = review_reasons
    WHERE c.id = p_credit_id AND c.organization_id = p_organization_id AND c.matched_charge_id IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'PIX_OFX_CREDIT_BLOCKED:matched'; END IF;
    RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.link_pix_ofx_credit_to_paid_charge(uuid, uuid, uuid, uuid, text[])
    FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.link_pix_ofx_credit_to_paid_charge(uuid, uuid, uuid, uuid, text[]) TO service_role;

-- Manual confirmation, unchanged except that it takes the organization lock above.
CREATE OR REPLACE FUNCTION public.confirm_monthly_billing_pix_charge(
    p_organization_id uuid, p_charge_id uuid, p_confirmed_by uuid
) RETURNS boolean LANGUAGE plpgsql SECURITY INVOKER SET search_path = '' AS $$
DECLARE
    charge public.monthly_billing_charges%ROWTYPE;
    confirmed_at timestamptz := clock_timestamp();
    item_count integer;
    item_total numeric;
    item_ids uuid[];
    updated_count integer;
BEGIN
    IF p_organization_id IS NULL OR p_charge_id IS NULL OR p_confirmed_by IS NULL THEN
        RAISE EXCEPTION 'INVALID_MONTHLY_PIX_CONFIRMATION';
    END IF;
    -- Same lock as the OFX import, confirmation and link of this organization, so a
    -- hand confirmation is always seen by the warnings of a concurrent OFX one.
    PERFORM pg_advisory_xact_lock(hashtextextended('pix_ofx:' || p_organization_id::text, 0));
    SELECT * INTO charge FROM public.monthly_billing_charges c
    WHERE c.id = p_charge_id AND c.organization_id = p_organization_id AND c.status = 'open'
    FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'MONTHLY_BILLING_PIX_NOT_OPEN'; END IF;
    PERFORM l.id FROM public.leads l WHERE l.id = charge.patient_id AND l.organization_id = p_organization_id FOR UPDATE;
    IF NOT FOUND THEN RAISE EXCEPTION 'MONTHLY_BILLING_PATIENT_CHANGED'; END IF;
    PERFORM a.id FROM public.appointments a
    JOIN public.monthly_billing_charge_items i ON i.appointment_id = a.id
        AND i.organization_id = a.organization_id AND i.charge_id = charge.id
    ORDER BY a.id FOR UPDATE OF a;
    SELECT count(*), COALESCE(sum(i.amount_cents), 0), array_agg(i.appointment_id ORDER BY i.appointment_id)
    INTO item_count, item_total, item_ids FROM public.monthly_billing_charge_items i
    WHERE i.charge_id = charge.id AND i.organization_id = p_organization_id;
    IF item_count <> cardinality(charge.appointment_ids) OR item_ids IS DISTINCT FROM charge.appointment_ids
        OR item_total <> charge.amount_cents THEN
        RAISE EXCEPTION 'MONTHLY_BILLING_PIX_ITEMS_CHANGED';
    END IF;
    IF EXISTS (
        SELECT 1 FROM public.monthly_billing_charge_items i
        LEFT JOIN public.appointments a ON a.id = i.appointment_id AND a.organization_id = i.organization_id
        WHERE i.charge_id = charge.id AND i.organization_id = p_organization_id
            AND (a.id IS NULL OR a.lead_id IS DISTINCT FROM charge.patient_id OR a.provider <> 'crm'
                OR a.status <> 'confirmed' OR a.attendance IS DISTINCT FROM 'attended'
                OR a.starts_at IS DISTINCT FROM i.starts_at OR a.payment_status = 'paid')
    ) THEN RAISE EXCEPTION 'MONTHLY_BILLING_PIX_APPOINTMENT_CHANGED'; END IF;
    UPDATE public.appointments a
    SET payment_status = 'paid', paid_at = confirmed_at, paid_by = p_confirmed_by,
        payment_due_at = NULL, updated_at = confirmed_at
    FROM public.monthly_billing_charge_items i
    WHERE i.charge_id = charge.id AND i.organization_id = p_organization_id
        AND a.id = i.appointment_id AND a.organization_id = i.organization_id
        AND a.payment_status IS DISTINCT FROM 'paid';
    GET DIAGNOSTICS updated_count = ROW_COUNT;
    IF updated_count <> item_count THEN RAISE EXCEPTION 'MONTHLY_BILLING_PIX_APPOINTMENT_CHANGED'; END IF;
    UPDATE public.monthly_billing_charges SET status = 'paid', paid_by = p_confirmed_by, paid_at = confirmed_at
    WHERE id = charge.id AND organization_id = p_organization_id AND status = 'open';
    IF NOT FOUND THEN RAISE EXCEPTION 'MONTHLY_BILLING_PIX_NOT_OPEN'; END IF;
    IF charge.source_request_id IS NOT NULL THEN
        UPDATE public.monthly_billing_pix_requests SET status = 'paid', updated_at = confirmed_at
        WHERE id = charge.source_request_id AND organization_id = p_organization_id AND status IN ('ready', 'sent', 'manual_pending', 'needs_review');
        IF NOT FOUND THEN RAISE EXCEPTION 'MONTHLY_BANK_PIX_REQUEST_LINK_CHANGED'; END IF;
    END IF;
    RETURN true;
END;
$$;
REVOKE ALL ON FUNCTION public.confirm_monthly_billing_pix_charge(uuid, uuid, uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.confirm_monthly_billing_pix_charge(uuid, uuid, uuid) TO service_role;
