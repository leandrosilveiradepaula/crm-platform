import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ROLE_PERMISSIONS, invitationRole, isBillingOnlyRole, isOwnAgendaOnlyRole, roleAllowsPermission } from '../src/lib/permission-matrix';
import { teamRoleLabel, teamRoles, teamRoleId, roleNeedsProfessional } from '../src/config/team-roles';
import { keepsAnAdministrator, normalizeEmail, professionalIdInput, professionalOfUser, relinkProfessional, sanitizeMemberUpdate } from '../src/config/team';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const A = '11111111-1111-4111-8111-111111111111';
const B = '22222222-2222-4222-8222-222222222222';

describe('Terapeuta role', () => {
    it('has no CRM permission and is confined to its own agenda', () => {
        expect(ROLE_PERMISSIONS.therapist).toEqual([]);
        expect(roleAllowsPermission('therapist', 'leads:edit')).toBe(false);
        expect(roleAllowsPermission('therapist', 'clients:view_all')).toBe(false);
        expect(isOwnAgendaOnlyRole('therapist')).toBe(true);
        for (const role of ['admin', 'manager', 'vendedor', 'support']) expect(isOwnAgendaOnlyRole(role)).toBe(false);
        expect(invitationRole('therapist')).toBe('therapist');
        expect(invitationRole('sales')).toBe('vendedor');
        expect(invitationRole('finance')).toBe('finance');
        expect(invitationRole('owner')).toBeNull();
        expect(isBillingOnlyRole('finance')).toBe(true);
        expect(isBillingOnlyRole('manager')).toBe(false);
    });

    it('is offered in the clinic layout only, with plain descriptions', () => {
        const care = teamRoles(true).map((role) => role.id);
        expect(care).toEqual(['admin', 'manager', 'finance', 'sales', 'therapist', 'support']);
        expect(teamRoles(false).map((role) => role.id)).toContain('finance');
        expect(teamRoles(false).map((role) => role.id)).not.toContain('therapist');
        expect(teamRoleLabel('therapist', true)).toBe('Terapeuta');
        expect(teamRoleLabel('vendedor', true)).toBe('Recepção');
        expect(teamRoleLabel('vendedor', false)).toBe('Vendedor');
        expect(teamRoleLabel('support', true)).toBe('Consulta');
        expect(teamRoleLabel('finance', true)).toBe('Financeiro');
        expect(teamRoleLabel('???', true)).toBe('Sem perfil definido');
        // The old list said "clientes e contratos" in the clinic too.
        expect(teamRoles(true).map((role) => role.description).join(' ')).not.toMatch(/contratos|clientes/);
        expect(teamRoleId('vendedor')).toBe('sales');
        expect(teamRoleId('support')).toBe('support');
        expect(roleNeedsProfessional('therapist')).toBe(true);
        expect(roleNeedsProfessional('sales')).toBe(false);
        expect(roleNeedsProfessional('finance')).toBe(false);
        expect(ROLE_PERMISSIONS.finance).toEqual(['billing:view', 'billing:confirm']);
        expect(roleAllowsPermission('finance', 'leads:edit')).toBe(false);
        expect(roleAllowsPermission('finance', 'settings:manage_organization')).toBe(false);
    });

    it('gets only "Minha agenda" from the shell and the dashboard sends it back there', () => {
        expect(read('src/lib/workspace-shell.ts')).toContain('if (isOwnAgendaOnlyRole(role)) return { professionalOnly: true, ownAgendaOnly: true, billingOnly: false };');
        const layout = read('src/app/(dashboard)/layout.tsx');
        expect(layout).toContain("headers()).get('X-Crm-Pathname')");
        expect(layout).toContain('redirect(OWN_AGENDA_PATH)');
        expect(read('src/middleware.ts')).toContain("requestHeaders.set('X-Crm-Pathname', pathname)");
        expect(read('src/app/(dashboard)/minha-agenda/actions.ts')).toContain('requireSessionContext({ allowOwnAgendaOnly: true })');
    });
});

describe('Equipe rules', () => {
    it('accepts only name, phone and a known role', () => {
        expect(sanitizeMemberUpdate({ name: ' Ana ', phone: ' 11 9 ', role: 'sales' })).toEqual({ ok: true, value: { full_name: 'Ana', phone: '11 9', role: 'vendedor' } });
        expect(sanitizeMemberUpdate({ email: 'x@y.z' }).ok).toBe(false);
        expect(sanitizeMemberUpdate({ status: 'active' }).ok).toBe(false);
        expect(sanitizeMemberUpdate({ role: 'owner' }).ok).toBe(false);
        expect(sanitizeMemberUpdate({ name: '' }).ok).toBe(false);
        expect(sanitizeMemberUpdate([]).ok).toBe(false);
    });

    it('normalizes e-mails and professional ids', () => {
        expect(normalizeEmail('  Ana@Clinica.COM ')).toBe('ana@clinica.com');
        expect(normalizeEmail('ana')).toBeNull();
        expect(professionalIdInput('')).toBeNull();
        expect(professionalIdInput('prof_1')).toBe('prof_1');
        expect(professionalIdInput('../x')).toBeUndefined();
    });

    it('keeps at least one active administrator', () => {
        expect(keepsAnAdministrator({ currentRole: 'admin', currentStatus: 'active', nextRole: 'manager', nextActive: true, otherActiveAdmins: 0 })).toBe(false);
        expect(keepsAnAdministrator({ currentRole: 'admin', currentStatus: 'active', nextRole: 'admin', nextActive: false, otherActiveAdmins: 0 })).toBe(false);
        expect(keepsAnAdministrator({ currentRole: 'admin', currentStatus: 'active', nextRole: 'manager', nextActive: true, otherActiveAdmins: 1 })).toBe(true);
        expect(keepsAnAdministrator({ currentRole: 'vendedor', currentStatus: 'active', nextRole: 'therapist', nextActive: true, otherActiveAdmins: 0 })).toBe(true);
    });

    it('links one professional per person and moves a professional between people', () => {
        const links = { p1: A, p2: A, p3: B };
        expect(relinkProfessional(links, A, 'p3')).toEqual({ p3: A });
        expect(relinkProfessional(links, B, null)).toEqual({ p1: A, p2: A });
        expect(professionalOfUser({ p3: B }, B.toUpperCase())).toBe('p3');
        expect(professionalOfUser({}, A)).toBeNull();
    });

    it('makes invitations server-only in the database', () => {
        const sql = read('supabase/migrations/20261216000000_platform_team_roles.sql');
        expect(sql).toContain('REVOKE ALL ON TABLE public.invitations FROM authenticated;');
        expect(sql).toContain('ADD COLUMN IF NOT EXISTS professional_id text');
    });
});
