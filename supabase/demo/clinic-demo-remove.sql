-- Remove os dados de demonstração da clínica (criados por clinic-demo-seed.sql).
--
-- Apaga somente o que o seed marcou:
--   leads.external_ref começando com 'demo:'           (pessoas fictícias)
--   omnichannel_conversations.external_id 'sim:demo-'   (conversas simuladas; mensagens vão junto)
--   appointments.external_id começando com 'demo-'      (agenda simulada)
--   activities.related_to com {"demo": true}          (tarefas)
--   waitlist_entries e lead_events das pessoas fictícias (vão junto com o lead)
--   serviços e profissionais da agenda com id 'demo-'   (o restante da configuração fica)
--   base de conhecimento do assistente com {"demo": true} e documentos 'demo-' (o que a equipe salvou fica)
-- Nada criado pela equipe é tocado. Pode rodar mais de uma vez.

DO $$
DECLARE
  org uuid;
BEGIN
  SELECT organization_id INTO org FROM public.app_settings
   WHERE key = 'lead_funnel' AND value->>'preset' = 'psychology_clinic' AND organization_id IS NOT NULL
   ORDER BY updated_at DESC NULLS LAST LIMIT 1;
  IF org IS NULL THEN
    RAISE NOTICE 'Nenhuma organização com a jornada de clínica; nada a remover.';
    RETURN;
  END IF;

  DELETE FROM public.team_messages
   WHERE organization_id = org AND conversation_id IN (
     SELECT id FROM public.omnichannel_conversations WHERE organization_id = org AND external_id LIKE 'sim:demo-%');
  DELETE FROM public.omnichannel_conversations WHERE organization_id = org AND external_id LIKE 'sim:demo-%';
  DELETE FROM public.appointments WHERE organization_id = org AND external_id LIKE 'demo-%';
  DELETE FROM public.activities WHERE organization_id = org AND related_to @> '{"demo": true}'::jsonb;
  DELETE FROM public.leads WHERE organization_id = org AND external_ref LIKE 'demo:%';
  DELETE FROM public.service_agent_documents WHERE organization_id = org AND file_name LIKE 'demo-%';
  DELETE FROM public.app_settings WHERE organization_id = org AND key = 'service_agent' AND value->>'demo' = 'true';

  UPDATE public.app_settings
     SET value = jsonb_set(jsonb_set(value,
           '{services}', COALESCE((SELECT jsonb_agg(s) FROM jsonb_array_elements(value->'services') s WHERE s->>'id' NOT LIKE 'demo-%'), '[]'::jsonb)),
           '{professionals}', COALESCE((SELECT jsonb_agg(p) FROM jsonb_array_elements(value->'professionals') p WHERE p->>'id' NOT LIKE 'demo-%'), '[]'::jsonb)),
         updated_at = now()
   WHERE organization_id = org AND key = 'scheduling' AND jsonb_typeof(value->'services') = 'array';
END $$;
