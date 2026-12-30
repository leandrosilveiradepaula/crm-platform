import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { createFakeDb } from './helpers/fake-supabase';
import {
    createOrganization, hashResetToken as scriptHash, INVITATION_DAYS, inviteAdministrator, issuePasswordLink, listOrganizations,
    newResetToken as scriptToken, normalizeEmail, organizationName, RESET_LINK_HOURS as SCRIPT_RESET_HOURS, setOrganizationStatus,
} from '../scripts/lib/provisioning.mjs';
import { hashResetToken } from '../src/lib/reset-token';
import { RESET_LINK_HOURS, RESET_TOKEN_PATTERN } from '../src/config/password-reset';
import { INVITATION_DAYS as APP_INVITATION_DAYS, normalizeEmail as appNormalizeEmail } from '../src/config/team';

const NOW = Date.UTC(2027, 0, 10, 12, 0, 0);
const ORG = '11111111-1111-4111-8111-111111111111';

describe('operator provisioning', () => {
    it('agrees with the application on token hashing, link lifetimes and e-mail rules', () => {
        const token = scriptToken();
        expect(token).toMatch(RESET_TOKEN_PATTERN);
        expect(scriptHash(token)).toBe(hashResetToken(token));
        expect(SCRIPT_RESET_HOURS).toBe(RESET_LINK_HOURS);
        expect(INVITATION_DAYS).toBe(APP_INVITATION_DAYS);
        for (const value of ['  Pessoa@Exemplo.com ', 'sem-arroba', '', null, 'a@b']) expect(normalizeEmail(value)).toBe(appNormalizeEmail(value));
    });

    it('O-3: creates the company and the pending invitation of its first administrator', async () => {
        const db = createFakeDb();
        const result = await createOrganization(db.client, { name: '  Clínica   Exemplo ', adminEmail: 'Admin@Exemplo.com', now: NOW });
        expect(db.tables.organizations).toEqual([expect.objectContaining({ id: result.organizationId, name: 'Clínica Exemplo' })]);
        expect(db.tables.invitations).toEqual([expect.objectContaining({
            id: result.invitationId, email: 'admin@exemplo.com', role: 'admin', organization_id: result.organizationId, invited_by: null,
            expires_at: new Date(NOW + 7 * 86_400_000).toISOString(),
        })]);
    });

    it('O-3: refuses an empty name, a bad e-mail and an e-mail that already has access', async () => {
        const db = createFakeDb();
        await expect(createOrganization(db.client, { name: ' ', adminEmail: 'a@exemplo.com' })).rejects.toThrow(/nome/);
        await expect(createOrganization(db.client, { name: 'Clínica', adminEmail: 'x' })).rejects.toThrow(/e-mail/);
        expect(organizationName('A')).toBeNull();
        db.tables.organizations = [{ id: ORG, name: 'Clínica' }];
        db.tables.profiles = [{ id: 'p1', email: 'Admin@Exemplo.com', organization_id: ORG, status: 'active' }];
        await expect(inviteAdministrator(db.client, { organizationId: ORG, adminEmail: 'admin@exemplo.com' })).rejects.toThrow(/já tem acesso/);
        await expect(inviteAdministrator(db.client, { organizationId: 'nope', adminEmail: 'novo@exemplo.com' })).rejects.toThrow(/Organização/);
    });

    it('a new invitation for the same e-mail revokes the previous one', async () => {
        const db = createFakeDb();
        db.tables.organizations = [{ id: ORG, name: 'Clínica' }];
        await inviteAdministrator(db.client, { organizationId: ORG, adminEmail: 'novo@exemplo.com', now: NOW });
        await inviteAdministrator(db.client, { organizationId: ORG, adminEmail: 'novo@exemplo.com', now: NOW + 1000 });
        expect(db.tables.invitations.map((i) => i.status ?? 'pending')).toEqual(['revoked', 'pending']);
    });

    it('issues a hashed, expiring password link for the active person with that e-mail and revokes the older one', async () => {
        const db = createFakeDb();
        db.tables.profiles = [{ id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', email: 'Pessoa@Exemplo.com', organization_id: ORG, status: 'active' }];
        const first = await issuePasswordLink(db.client, { email: 'pessoa@exemplo.com', now: NOW });
        const second = await issuePasswordLink(db.client, { email: 'pessoa@exemplo.com', now: NOW + 1000 });
        expect(db.tables.password_reset_tokens).toHaveLength(2);
        expect(db.tables.password_reset_tokens[0].revoked_at).toBeTruthy();
        expect(db.tables.password_reset_tokens[1]).toMatchObject({ token_hash: hashResetToken(second.token), organization_id: ORG, created_by: null });
        expect(JSON.stringify(db.tables.password_reset_tokens)).not.toContain(first.token);
        expect(new Date(second.expiresAt).getTime()).toBe(NOW + 1000 + 24 * 3_600_000);
    });

    it('refuses a password link for an unknown, duplicated or inactive e-mail', async () => {
        const db = createFakeDb();
        await expect(issuePasswordLink(db.client, { email: 'ninguem@exemplo.com' })).rejects.toThrow(/única/);
        db.tables.profiles = [
            { id: 'a', email: 'dup@exemplo.com', organization_id: ORG, status: 'active' }, { id: 'b', email: 'dup@exemplo.com', organization_id: ORG, status: 'active' },
            { id: 'c', email: 'off@exemplo.com', organization_id: ORG, status: 'inactive' },
        ];
        await expect(issuePasswordLink(db.client, { email: 'dup@exemplo.com' })).rejects.toThrow(/única/);
        await expect(issuePasswordLink(db.client, { email: 'off@exemplo.com' })).rejects.toThrow(/sem acesso/);
    });

    it('suspends and resumes a company, and lists companies', async () => {
        const db = createFakeDb();
        db.tables.organizations = [{ id: ORG, name: 'Clínica', status: 'active', suspended_at: null }];
        expect(await setOrganizationStatus(db.client, { organizationId: ORG, suspended: true, reason: ' contrato encerrado ', now: NOW })).toMatchObject({ status: 'suspended' });
        expect(db.tables.organizations[0]).toMatchObject({ status: 'suspended', suspended_at: new Date(NOW).toISOString(), suspended_reason: 'contrato encerrado' });
        await setOrganizationStatus(db.client, { organizationId: ORG, suspended: false });
        expect(db.tables.organizations[0]).toMatchObject({ status: 'active', suspended_at: null, suspended_reason: null });
        await expect(setOrganizationStatus(db.client, { organizationId: '22222222-2222-4222-8222-222222222222', suspended: true })).rejects.toThrow(/não encontrada/);
        expect(await listOrganizations(db.client)).toHaveLength(1);
    });

    it('the command line asks for confirmation before writing and never prints keys', () => {
        const source = readFileSync('scripts/provision-organization.mjs', 'utf8');
        expect(source).toContain("flags.yes !== true");
        expect(source).not.toMatch(/console\.(log|error)\([^)]*\bkey\b/);
    });
});
