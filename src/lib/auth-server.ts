import { headers } from 'next/headers';
import { getSession } from './session';
import { createAdminClient } from './supabase/admin';
import { isBillingOnlyRole, isOwnAgendaOnlyRole } from './permission-matrix';
import { OrganizationService } from '../services/OrganizationService';
import { BLOCKED_SESSION_ERROR } from '../config/subscription';

export interface AuthorizedSessionContext {
    userId: string;
    organizationId: string;
    /** Stored role of the active profile (Recepção is "vendedor"). */
    role?: string | null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Fail closed on every privileged request. The signed Iron Session proves who
 * signed in, NOT whether that profile remains active or belongs to the same
 * organization. Always use the trusted server-side profiles row.
 *
 * Never use JWT user_metadata, an X-User-Id supplied by a client or the old
 * organizationId cached in an Iron Session for authorization.
 */
export interface SessionContextOptions {
    /**
     * The request belongs to "Minha agenda" or to the shell every signed-in
     * person needs (theme, own profile, vocabulary). Only then may a role
     * confined to its own agenda (Terapeuta) pass.
     */
    allowOwnAgendaOnly?: boolean;
    /** The finance profile may use only billing pages and billing permissions. */
    allowBillingOnly?: boolean;
}

export async function requireSessionContext(options: SessionContextOptions = {}): Promise<AuthorizedSessionContext> {
    const session = await getSession();

    if (!session.isLoggedIn || !session.userId || !UUID.test(session.userId)) {
        throw new Error('Unauthorized: No active session');
    }

    const admin = createAdminClient();
    const { data: profile, error } = await admin
        .from('profiles')
        .select('organization_id,status,role,session_not_before')
        .eq('id', session.userId)
        .maybeSingle();

    if (error || !profile || profile.status !== 'active' ||
        typeof profile.organization_id !== 'string' ||
        !UUID.test(profile.organization_id)) {
        throw new Error('Unauthorized: Profile unavailable, inactive or without organization');
    }
    // A password reset or change ends every sign-in made before it.
    const notBefore = (profile as { session_not_before?: string | null }).session_not_before;
    if (notBefore && (session.issuedAt ?? 0) < Date.parse(notBefore)) {
        throw new Error('Unauthorized: Session ended');
    }
    // A suspended company, an ended trial or a cancelled subscription opens nothing, even for people already signed in.
    if (await OrganizationService.isBlocked(profile.organization_id)) {
        throw new Error(BLOCKED_SESSION_ERROR);
    }
    // A therapist sees only their own agenda: patients, conversations and
    // every other screen stay closed to them on the server, not just hidden.
    if (!options.allowOwnAgendaOnly && isOwnAgendaOnlyRole((profile as { role?: string | null }).role)) {
        throw new Error('Forbidden: this profile only opens its own agenda');
    }
    if (!options.allowBillingOnly && isBillingOnlyRole((profile as { role?: string | null }).role)) {
        throw new Error('Forbidden: this profile only opens financial pages');
    }

    return {
        userId: session.userId,
        organizationId: profile.organization_id,
        role: (profile as { role?: string | null }).role ?? null,
    };
}

/** A middleware-injected header is an assertion, not an authority. */
export async function requireUserId(): Promise<string> {
    const context = await requireSessionContext();
    const requestHeaders = await headers();
    if (requestHeaders.get('X-User-Id') !== context.userId) {
        throw new Error('Unauthorized: Invalid user header');
    }
    return context.userId;
}
