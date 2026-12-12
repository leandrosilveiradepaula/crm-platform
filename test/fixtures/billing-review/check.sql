-- Run only in disposable PostgreSQL, after the price and review migrations.
DO $$ BEGIN
 IF has_function_privilege('anon', 'public.list_billing_review(uuid,timestamptz,uuid,integer)', 'EXECUTE') OR
    has_function_privilege('authenticated', 'public.list_billing_review(uuid,timestamptz,uuid,integer)', 'EXECUTE') THEN
   RAISE EXCEPTION 'unexpected queue access';
 END IF;
END $$;
SET ROLE service_role;
SELECT public.record_appointment_price_snapshot('00000000-0000-0000-0000-000000000001','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',NULL,'s1','plan','p1','Plano A',9000,9000,'cccccccc-cccc-cccc-cccc-cccccccccccc','{"version":1}'::jsonb);
DO $$ BEGIN
 IF (SELECT count(*) FROM public.list_billing_review('00000000-0000-0000-0000-000000000001',NULL,NULL,51)) <> 2 THEN RAISE EXCEPTION 'unexpected row count'; END IF;
 IF EXISTS (SELECT 1 FROM public.list_billing_review('00000000-0000-0000-0000-000000000001',NULL,NULL,51) WHERE patient_name <> 'Paciente A') THEN RAISE EXCEPTION 'tenant leak'; END IF;
 IF NOT EXISTS (SELECT 1 FROM public.list_billing_review('00000000-0000-0000-0000-000000000001',NULL,NULL,51) WHERE appointment_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb' AND amount_cents = 9000 AND plan_name = 'Plano A' AND payment_status IS NULL) THEN RAISE EXCEPTION 'incorrect price'; END IF;
 IF (SELECT count(*) FROM public.list_billing_review('00000000-0000-0000-0000-000000000001','2026-12-01T10:00:00.123456Z','dddddddd-dddd-dddd-dddd-dddddddddddd',51)) <> 1 THEN RAISE EXCEPTION 'cursor skipped or duplicated'; END IF;
 IF (SELECT patient_name FROM public.list_billing_review('00000000-0000-0000-0000-000000000002',NULL,NULL,51)) <> 'Paciente B' THEN RAISE EXCEPTION 'incorrect tenant'; END IF;
 BEGIN
  PERFORM * FROM public.list_billing_review('00000000-0000-0000-0000-000000000001',NULL,NULL,52);
  RAISE EXCEPTION 'expected limit rejection';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'INVALID_BILLING_REVIEW_PAGE' THEN RAISE; END IF; END;
END $$;
RESET ROLE;
UPDATE public.appointments SET service_id = 'different' WHERE id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
SET ROLE service_role;
DO $$ BEGIN
 IF NOT EXISTS (SELECT 1 FROM public.list_billing_review('00000000-0000-0000-0000-000000000001',NULL,NULL,51) WHERE appointment_id = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb' AND price_mismatch AND amount_cents IS NULL AND plan_name IS NULL) THEN RAISE EXCEPTION 'stale price exposed'; END IF;
END $$;
