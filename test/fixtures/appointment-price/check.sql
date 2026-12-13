DO $$ BEGIN
 IF has_table_privilege('anon', 'public.appointment_price_snapshots', 'SELECT') OR
    has_table_privilege('authenticated', 'public.appointment_price_snapshots', 'INSERT') OR
    has_table_privilege('service_role', 'public.appointment_price_snapshots', 'UPDATE') OR
    has_function_privilege('authenticated', 'public.record_appointment_price_snapshot(uuid,uuid,uuid,bigint,text,text,text,text,numeric,numeric,uuid,jsonb)', 'EXECUTE') THEN
   RAISE EXCEPTION 'unexpected access';
 END IF;
END $$;
SET ROLE service_role;
DO $$ BEGIN
 BEGIN
  PERFORM public.record_appointment_price_snapshot('00000000-0000-0000-0000-000000000001','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',NULL,'s1','particular',NULL,NULL,15000,NULL,'cccccccc-cccc-cccc-cccc-cccccccccccc','{"version":2}'::jsonb);
  RAISE EXCEPTION 'expected settings conflict';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'PRICE_SETTINGS_CHANGED' THEN RAISE; END IF; END;
END $$;
SELECT public.record_appointment_price_snapshot('00000000-0000-0000-0000-000000000001','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',NULL,'s1','plan','p1','Plano A',9000,9000,'cccccccc-cccc-cccc-cccc-cccccccccccc','{"version":1}'::jsonb);
DO $$ BEGIN
 BEGIN
  PERFORM public.record_appointment_price_snapshot('00000000-0000-0000-0000-000000000001','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',NULL,'s1','particular',NULL,NULL,15000,NULL,'cccccccc-cccc-cccc-cccc-cccccccccccc','{"version":1}'::jsonb);
  RAISE EXCEPTION 'expected stale rejection';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'STALE_APPOINTMENT_PRICE' THEN RAISE; END IF; END;
 BEGIN
  PERFORM public.record_appointment_price_snapshot('00000000-0000-0000-0000-000000000001','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',1,'s1','particular',NULL,NULL,2.5,NULL,'cccccccc-cccc-cccc-cccc-cccccccccccc','{"version":1}'::jsonb);
  RAISE EXCEPTION 'expected fraction rejection';
 EXCEPTION WHEN check_violation THEN NULL; END;
 BEGIN
  PERFORM public.record_appointment_price_snapshot('00000000-0000-0000-0000-000000000001','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','dddddddd-dddd-dddd-dddd-dddddddddddd',1,'s1','particular',NULL,NULL,15000,NULL,'cccccccc-cccc-cccc-cccc-cccccccccccc','{"version":1}'::jsonb);
  RAISE EXCEPTION 'expected patient mismatch rejection';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'APPOINTMENT_NOT_ELIGIBLE' THEN RAISE; END IF; END;
 BEGIN
  PERFORM public.record_appointment_price_snapshot('00000000-0000-0000-0000-000000000001','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',1,'other','particular',NULL,NULL,15000,NULL,'cccccccc-cccc-cccc-cccc-cccccccccccc','{"version":1}'::jsonb);
  RAISE EXCEPTION 'expected service mismatch rejection';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'APPOINTMENT_NOT_ELIGIBLE' THEN RAISE; END IF; END;
 BEGIN
  PERFORM public.record_appointment_price_snapshot('00000000-0000-0000-0000-000000000002','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',1,'s1','particular',NULL,NULL,15000,NULL,'cccccccc-cccc-cccc-cccc-cccccccccccc','{"version":1}'::jsonb);
  RAISE EXCEPTION 'expected tenant rejection';
 EXCEPTION WHEN raise_exception THEN IF SQLERRM <> 'APPOINTMENT_NOT_ELIGIBLE' THEN RAISE; END IF; END;
 BEGIN
  PERFORM public.record_appointment_price_snapshot('00000000-0000-0000-0000-000000000001','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',1,'s1','plan',NULL,NULL,9000,9000,'cccccccc-cccc-cccc-cccc-cccccccccccc','{"version":1}'::jsonb);
  RAISE EXCEPTION 'expected coverage rejection';
 EXCEPTION WHEN check_violation THEN NULL; END;
END $$;
SELECT public.record_appointment_price_snapshot('00000000-0000-0000-0000-000000000001','bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',1,'s1','particular',NULL,NULL,15000,NULL,'cccccccc-cccc-cccc-cccc-cccccccccccc','{"version":1}'::jsonb);
RESET ROLE;
DO $$ BEGIN
 IF (SELECT count(*) FROM public.appointment_price_snapshots) <> 2 THEN RAISE EXCEPTION 'unexpected history'; END IF;
END $$;
DELETE FROM public.leads WHERE id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
DO $$ BEGIN
 IF EXISTS (SELECT 1 FROM public.appointment_price_snapshots) THEN RAISE EXCEPTION 'cascade failed'; END IF;
END $$;
