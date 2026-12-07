/**
 * Equipe (team) rules shared by the server and its tests. Pure functions: the
 * service does the storage.
 */
import { invitationRole } from '../lib/permission-matrix';
import type { Role } from '../types/auth';

export const TEAM_LIMITS = { name: 160, phone: 60, email: 254 } as const;
export const INVITATION_DAYS = 7;

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PROFESSIONAL_ID = /^[A-Za-z0-9_-]{1,40}$/;

/** Trimmed, lowercased e-mail, or null when it is not one. */
export function normalizeEmail(value: unknown): string | null {
    if (typeof value !== 'string') return null;
    const email = value.trim().toLowerCase();
    return email.length <= TEAM_LIMITS.email && EMAIL.test(email) ? email : null;
}

/** A professional id of the Agenda, null for "none", undefined when invalid. */
export function professionalIdInput(value: unknown): string | null | undefined {
    if (value === null || value === undefined || value === '') return null;
    return typeof value === 'string' && PROFESSIONAL_ID.test(value) ? value : undefined;
}

export interface MemberUpdateInput {
    name?: unknown;
    phone?: unknown;
    role?: unknown;
}

export type MemberUpdate = { full_name?: string; phone?: string; role?: Role };

/**
 * Only name, phone and role can change. E-mail is the sign-in and stays as
 * it is (changing the profile copy would not change the login). Anything else
 * in the object from the browser is refused, never written.
 */
export function sanitizeMemberUpdate(input: unknown): { ok: true; value: MemberUpdate } | { ok: false; error: string } {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return { ok: false, error: 'Dados inválidos.' };
    const raw = input as Record<string, unknown>;
    if (Object.keys(raw).some((key) => !['name', 'phone', 'role'].includes(key))) return { ok: false, error: 'Campos inválidos.' };
    const value: MemberUpdate = {};
    if (raw.name !== undefined) {
        if (typeof raw.name !== 'string' || !raw.name.trim() || raw.name.trim().length > TEAM_LIMITS.name) return { ok: false, error: 'Informe o nome (até 160 letras).' };
        value.full_name = raw.name.trim();
    }
    if (raw.phone !== undefined) {
        if (typeof raw.phone !== 'string' || raw.phone.trim().length > TEAM_LIMITS.phone) return { ok: false, error: 'Telefone inválido.' };
        value.phone = raw.phone.trim();
    }
    if (raw.role !== undefined) {
        const role = invitationRole(raw.role);
        if (!role) return { ok: false, error: 'Perfil de acesso inválido.' };
        value.role = role;
    }
    return { ok: true, value };
}

/**
 * The organization never loses its last active administrator: neither by a
 * role change nor by turning the access off. `otherActiveAdmins` counts the
 * active administrators besides the person being changed.
 */
export function keepsAnAdministrator(input: { currentRole: string | null; currentStatus: string | null; nextRole: string | null; nextActive: boolean; otherActiveAdmins: number }): boolean {
    const wasActiveAdmin = input.currentRole === 'admin' && input.currentStatus === 'active';
    const staysActiveAdmin = input.nextRole === 'admin' && input.nextActive;
    return !wasActiveAdmin || staysActiveAdmin || input.otherActiveAdmins > 0;
}

/**
 * Links of professionals to users after linking `userId` to `professionalId`
 * (or to nobody). One professional per person on the Equipe screen: the
 * person's other links are removed; a professional linked to someone else
 * moves to this person.
 */
export function relinkProfessional(links: Record<string, string>, userId: string, professionalId: string | null): Record<string, string> {
    const user = userId.toLowerCase();
    const next = Object.fromEntries(Object.entries(links).filter(([, linked]) => linked !== user));
    if (professionalId) next[professionalId] = user;
    return next;
}

/** The professional linked to this user (first one when there are several). */
export function professionalOfUser(links: Record<string, string>, userId: string): string | null {
    const user = userId.toLowerCase();
    return Object.entries(links).find(([, linked]) => linked === user)?.[0] ?? null;
}
