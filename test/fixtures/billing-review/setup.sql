-- Run only in disposable PostgreSQL, after appointment-price/setup.sql.
ALTER TABLE public.leads ADD COLUMN contact_name text;
ALTER TABLE public.leads ADD COLUMN company text;
GRANT SELECT ON public.leads TO service_role;
UPDATE public.leads SET contact_name = 'Paciente A' WHERE id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
ALTER TABLE public.appointments ADD COLUMN starts_at timestamptz NOT NULL DEFAULT '2026-12-01T10:00:00.123456Z';
ALTER TABLE public.appointments ADD COLUMN payment_status text;
ALTER TABLE public.appointments ADD COLUMN professional_name text NOT NULL DEFAULT 'Profissional';
INSERT INTO public.appointments (id, organization_id, lead_id, service_id, service_name, provider, status, attendance)
VALUES ('dddddddd-dddd-dddd-dddd-dddddddddddd','00000000-0000-0000-0000-000000000001','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','s1','Consulta','crm','confirmed','attended'),
       ('eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee','00000000-0000-0000-0000-000000000001','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','s1','Consulta','crm','confirmed','no_show'),
       ('ffffffff-ffff-ffff-ffff-ffffffffffff','00000000-0000-0000-0000-000000000001','aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','s1','Consulta','simulated','confirmed','attended');
INSERT INTO public.leads VALUES ('11111111-1111-1111-1111-111111111111','00000000-0000-0000-0000-000000000002','Paciente B',NULL);
INSERT INTO public.appointments (id, organization_id, lead_id, service_id, service_name, provider, status, attendance)
VALUES ('22222222-2222-2222-2222-222222222222','00000000-0000-0000-0000-000000000002','11111111-1111-1111-1111-111111111111','s1','Consulta','crm','confirmed','attended');
