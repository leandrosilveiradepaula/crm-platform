-- Equipe: therapist role, professional on the invitation, server-only invitations.
--
-- 1. profiles.role has no CHECK constraint (dropped in 20260402100000); the
--    new role 'therapist' (Terapeuta) needs no schema change. Its permissions
--    live in src/lib/permission-matrix.ts: none besides "Minha agenda".
--
-- 2. An invitation may say which professional of the Agenda the person is,
--    so the link is made when the account is created.
--
-- 3. Invitations become server-only. The invitation id is the secret of the
--    invite link; until now any signed-in member of the organization could
--    read pending links (and create invitations with any role) straight
--    through the Supabase API. The app reads and writes this table only with
--    the service role.

ALTER TABLE public.invitations ADD COLUMN IF NOT EXISTS professional_id text;
ALTER TABLE public.invitations DROP CONSTRAINT IF EXISTS invitations_professional_id_check;
ALTER TABLE public.invitations ADD CONSTRAINT invitations_professional_id_check
  CHECK (professional_id IS NULL OR professional_id ~ '^[A-Za-z0-9_-]{1,40}$');
COMMENT ON COLUMN public.invitations.professional_id IS 'Profissional da agenda (Configurações → Agenda) ligado à pessoa quando ela cria a conta.';

ALTER TABLE public.invitations DROP CONSTRAINT IF EXISTS invitations_status_check;
ALTER TABLE public.invitations ADD CONSTRAINT invitations_status_check
  CHECK (status::text = ANY (ARRAY['pending'::text, 'accepted'::text, 'revoked'::text]));

CREATE INDEX IF NOT EXISTS idx_invitations_org_status
  ON public.invitations USING btree (organization_id, status);

ALTER TABLE public.invitations ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can view invitations from their organization" ON public.invitations;
DROP POLICY IF EXISTS "Admins and Managers can create invitations" ON public.invitations;
DROP POLICY IF EXISTS "Admins and Managers can update invitations" ON public.invitations;
DROP POLICY IF EXISTS crm_verified_tenant_boundary ON public.invitations;
REVOKE ALL ON TABLE public.invitations FROM anon;
REVOKE ALL ON TABLE public.invitations FROM authenticated;
GRANT ALL ON TABLE public.invitations TO service_role;
