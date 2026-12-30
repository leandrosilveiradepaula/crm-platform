// Operator tools for companies, first administrators and new password links.
// Pure functions over a Supabase service-role client, so they can be tested
// with a fake. The application never calls them: there is no public sign-up.
import { createHash, randomBytes } from 'node:crypto';

export const INVITATION_DAYS = 7;
export const RESET_LINK_HOURS = 24;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Same value as src/lib/reset-token.ts: SHA-256 hex of the token. */
export const hashResetToken = (token) => createHash('sha256').update(token, 'utf8').digest('hex');
export const newResetToken = () => randomBytes(32).toString('hex');

export function normalizeEmail(value) {
    if (typeof value !== 'string') return null;
    const email = value.trim().toLowerCase();
    return email.length <= 254 && EMAIL.test(email) ? email : null;
}

export function organizationName(value) {
    const name = typeof value === 'string' ? value.trim().replace(/\s+/g, ' ') : '';
    return name.length >= 2 && name.length <= 120 ? name : null;
}

function fail(message) {
    throw new Error(message);
}

/** Creates the company row and the invitation of its first administrator. */
export async function createOrganization(db, { name, adminEmail, now = Date.now() }) {
    const cleanName = organizationName(name) ?? fail('Informe o nome da clínica (2 a 120 caracteres).');
    const email = normalizeEmail(adminEmail) ?? fail('Informe um e-mail válido para o primeiro administrador.');
    const { data: org, error } = await db.from('organizations').insert({ name: cleanName }).select('id').single();
    if (error || !org) fail('Não foi possível criar a organização.');
    const invitation = await inviteAdministrator(db, { organizationId: org.id, adminEmail: email, now });
    return { organizationId: org.id, ...invitation };
}

/** A pending invitation with the administrator role, for a company that already exists. */
export async function inviteAdministrator(db, { organizationId, adminEmail, now = Date.now() }) {
    if (typeof organizationId !== 'string' || !UUID.test(organizationId)) fail('Organização inválida.');
    const email = normalizeEmail(adminEmail) ?? fail('Informe um e-mail válido para o administrador.');
    const { data: org } = await db.from('organizations').select('id').eq('id', organizationId).maybeSingle();
    if (!org) fail('Organização não encontrada.');
    const { data: existing } = await db.from('profiles').select('id').ilike('email', email.replace(/[\\%_]/g, (c) => '\\' + c)).limit(1);
    if (existing && existing.length) fail('Este e-mail já tem acesso ao sistema.');
    await db.from('invitations').update({ status: 'revoked', updated_at: new Date(now).toISOString() })
        .eq('organization_id', organizationId).eq('email', email).eq('status', 'pending');
    const expiresAt = new Date(now + INVITATION_DAYS * 86_400_000).toISOString();
    const { data, error } = await db.from('invitations')
        .insert({ email, role: 'admin', organization_id: organizationId, invited_by: null, expires_at: expiresAt })
        .select('id').single();
    if (error || !data) fail('Não foi possível criar o convite.');
    return { invitationId: data.id, expiresAt };
}

/** A single-use new password link for the active person with that e-mail. */
export async function issuePasswordLink(db, { email, now = Date.now() }) {
    const clean = normalizeEmail(email) ?? fail('Informe um e-mail válido.');
    const { data: rows } = await db.from('profiles').select('id,organization_id,status')
        .ilike('email', clean.replace(/[\\%_]/g, (c) => '\\' + c)).limit(2);
    if (!rows || rows.length !== 1) fail('Não há uma pessoa única com este e-mail.');
    const person = rows[0];
    if (person.status !== 'active' || !person.organization_id) fail('Esta pessoa está sem acesso ativo.');
    const stamp = new Date(now).toISOString();
    await db.from('password_reset_tokens').update({ revoked_at: stamp })
        .eq('organization_id', person.organization_id).eq('user_id', person.id).is('used_at', null).is('revoked_at', null);
    const token = newResetToken();
    const expiresAt = new Date(now + RESET_LINK_HOURS * 3_600_000).toISOString();
    const { error } = await db.from('password_reset_tokens').insert({
        organization_id: person.organization_id, user_id: person.id, token_hash: hashResetToken(token),
        created_by: null, created_at: stamp, expires_at: expiresAt,
    });
    if (error) fail('Não foi possível criar o link.');
    return { token, expiresAt, userId: person.id, organizationId: person.organization_id };
}

export async function setOrganizationStatus(db, { organizationId, suspended, reason, now = Date.now() }) {
    if (typeof organizationId !== 'string' || !UUID.test(organizationId)) fail('Organização inválida.');
    const stamp = new Date(now).toISOString();
    const patch = suspended
        ? { status: 'suspended', suspended_at: stamp, suspended_reason: typeof reason === 'string' ? reason.trim().slice(0, 300) || null : null, updated_at: stamp }
        : { status: 'active', suspended_at: null, suspended_reason: null, updated_at: stamp };
    const { data, error } = await db.from('organizations').update(patch).eq('id', organizationId).select('id,name,status').maybeSingle();
    if (error || !data) fail('Organização não encontrada.');
    return data;
}

export async function listOrganizations(db) {
    const { data, error } = await db.from('organizations').select('id,name,status,created_at').order('created_at');
    if (error) fail('Não foi possível listar as organizações.');
    return data ?? [];
}
