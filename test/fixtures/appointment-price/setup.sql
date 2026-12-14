CREATE ROLE anon;
CREATE ROLE authenticated;
CREATE ROLE service_role BYPASSRLS;
CREATE TABLE public.leads (id uuid PRIMARY KEY, organization_id uuid NOT NULL);
CREATE UNIQUE INDEX leads_id_organization_id_unique ON public.leads (id, organization_id);
CREATE TABLE public.app_settings (organization_id uuid NOT NULL, key text NOT NULL, value jsonb, PRIMARY KEY (organization_id, key));
GRANT SELECT, UPDATE ON public.app_settings TO service_role;
INSERT INTO public.app_settings VALUES ('00000000-0000-0000-0000-000000000001','scheduling','{"version":1}');
INSERT INTO public.app_settings VALUES ('00000000-0000-0000-0000-000000000002','scheduling','{"version":1}');
CREATE TABLE public.appointments (
 id uuid PRIMARY KEY, organization_id uuid NOT NULL, lead_id uuid, service_id text NOT NULL,
 service_name text NOT NULL, provider text NOT NULL, status text NOT NULL, attendance text
);
GRANT SELECT, UPDATE ON public.appointments TO service_role;
INSERT INTO public.leads VALUES ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','00000000-0000-0000-0000-000000000001');
INSERT INTO public.appointments VALUES ('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb','00000000-0000-0000-0000-000000000001',
 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa','s1','Consulta','crm','confirmed','attended');
