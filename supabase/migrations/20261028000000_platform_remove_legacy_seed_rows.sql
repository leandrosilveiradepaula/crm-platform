-- crm-platform: remove legacy default rows that historical migrations seed
-- into a fresh database. 20260220120000 inserts an 'organization' setting
-- ("Minha Empresa") and five pipeline stages without organization_id, and
-- 20260224000000 backfills them to the source CRM's legacy fallback tenant
-- (b4366e33-b8d5-4cbc-a7a7-8bd607031931). In this independent platform that
-- tenant does not exist: the rows belong to nobody and would leak the source
-- tenant id into every new installation. Each organization configures its own
-- settings and stages. Runs only while no profile belongs to that tenant, so
-- it never touches a database where the tenant is real. No data is created.
DO $$
DECLARE
  legacy constant uuid := 'b4366e33-b8d5-4cbc-a7a7-8bd607031931';
BEGIN
  IF EXISTS (SELECT 1 FROM public.profiles WHERE organization_id = legacy) THEN
    RAISE NOTICE 'PLATFORM_LEGACY_SEED_CLEANUP=SKIPPED (tenant in use)';
    RETURN;
  END IF;
  DELETE FROM public.app_settings
   WHERE organization_id = legacy AND key = 'organization'
     AND value->>'name' = 'Minha Empresa';
  DELETE FROM public.pipeline_stages
   WHERE organization_id = legacy
     AND name IN ('Lead', 'Qualificação', 'Proposta', 'Negociação', 'Fechado Ganho');
END $$;
