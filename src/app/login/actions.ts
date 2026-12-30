'use server';

import { createClient as createSupabaseClient } from '@supabase/supabase-js';
import { createAdminClient } from '@/lib/supabase/admin';
import { getSession, SESSION_TTL_SECONDS } from '@/lib/session';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { cookies, headers } from 'next/headers';
import { UserService } from '@/services/UserService';
import { invitationRole } from '@/lib/permission-matrix';
import { TeamService } from '@/services/TeamService';
import { AuthGuardService } from '@/services/AuthGuardService';
import { OrganizationService } from '@/services/OrganizationService';
import { requireSessionContext } from '@/lib/auth-server';
import { AUTH_LOCKED_MESSAGE, AUTH_SUSPENDED_MESSAGE } from '@/config/auth-guard';
import { ACCESS_MESSAGES, LIMIT_MESSAGES } from '@/config/subscription';
import { SubscriptionService } from '@/services/SubscriptionService';

export async function login(formData: FormData) {
    const email = formData.get('email') as string;
    const password = formData.get('password') as string;

    // Too many failures lock the e-mail and the address alike, with one message that says nothing about the account.
    const ip = AuthGuardService.clientIp(await headers());
    const emailKey = typeof email === 'string' ? email : '';
    if (await AuthGuardService.lockedUntil([{ bucket: 'login:email', value: emailKey }, { bucket: 'login:ip', value: ip }])) {
        return { error: AUTH_LOCKED_MESSAGE };
    }

    // Use raw supabase-js to avoid setting SSR cookies
    const supabase = createSupabaseClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
        { auth: { persistSession: false } }
    );

    const { data, error } = await supabase.auth.signInWithPassword({
        email,
        password,
    });

    if (error || !data.user || !data.session) {
        await Promise.all([AuthGuardService.recordFailure('login:email', emailKey), AuthGuardService.recordFailure('login:ip', ip)]);
        if (error?.message === 'Email not confirmed') {
            return { error: 'Por favor, confirme seu email antes de fazer login. Verifique sua caixa de entrada.' };
        }
        if (error?.message?.includes('Invalid login credentials')) {
            return { error: 'Email ou senha incorretos.' };
        }
        return { error: 'Email ou senha incorretos.' };
    }

    // Fetch tenant and revocation status from the server-owned profile only.
    // JWT user_metadata is user-editable and MUST NEVER control organization.
    const adminClient = createAdminClient();
    const { data: profile, error: profileError } = await adminClient
        .from('profiles')
        .select('organization_id,status')
        .eq('id', data.user.id)
        .maybeSingle();

    if (profileError || !profile || profile.status !== 'active' ||
        typeof profile.organization_id !== 'string' ||
        !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(profile.organization_id)) {
        return { error: 'Conta sem organização ativa. Entre em contato com o administrador.' };
    }
    const organizationId = profile.organization_id;
    const access = await OrganizationService.access(organizationId).catch(() => 'ok' as const);
    if (access !== 'ok') {
        return { error: access === 'suspended' ? AUTH_SUSPENDED_MESSAGE : ACCESS_MESSAGES[access] };
    }
    await AuthGuardService.clear('login:email', emailKey);

    // Save session
    const session = await getSession();
    session.destroy();

    const newSession = await getSession();
    newSession.userId = data.user.id;
    newSession.organizationId = organizationId;
    newSession.isLoggedIn = true;
    newSession.issuedAt = Date.now();
    await newSession.save();

    // Store JWT in httpOnly cookie (used by middleware to build X-Supabase-Token header)
    const cookieStore = await cookies();
    cookieStore.set('crm_access_token', data.session.access_token, {
        httpOnly: true,
        secure: process.env.NODE_ENV === 'production',
        sameSite: 'lax',
        maxAge: SESSION_TTL_SECONDS // same life as the sign-in session
    });

    revalidatePath('/', 'layout');
    redirect('/');
}

export async function validateInviteAction(token: string) {
    if (!token) return { success: false, error: 'Token não fornecido.' };
    // Wrong or used invitation links count against the address.
    const ip = AuthGuardService.clientIp(await headers());
    if (await AuthGuardService.lockedUntil([{ bucket: 'invite:ip', value: ip }])) return { success: false, error: AUTH_LOCKED_MESSAGE };
    const result = await UserService.validateInvitation(token);
    if (!result.success) await AuthGuardService.recordFailure('invite:ip', ip);
    return result;
}

export async function signup(formData: FormData) {
    const invite_token = formData.get('invite_token') as string;
    const password = formData.get('password') as string;
    const name = formData.get('name') as string;

    if (!invite_token) {
        return { error: 'Este sistema é exclusivo para convidados. Utilize um link de convite válido.' };
    }

    // 1. Validate the invite token securely on the server
    const inviteRes = await validateInviteAction(invite_token);
    
    if (!inviteRes.success || !('data' in inviteRes) || !inviteRes.data) {
        return { error: inviteRes.error || 'Convite inválido' };
    }

    const { email, role, organization_id, professional_id } = inviteRes.data as any;

    const supabase = createSupabaseClient(
        process.env.NEXT_PUBLIC_SUPABASE_URL!,
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
        { auth: { persistSession: false } }
    );

    // Full name is for display only. Role and organization stay exclusively
    // on the server-owned profile, derived from a verified invitation.
    const userMetadata = { full_name: name };

    // A company that is blocked or already at its people limit takes no new account.
    const blocked = await OrganizationService.access(organization_id).catch(() => 'ok' as const);
    if (blocked !== 'ok') return { error: blocked === 'suspended' ? AUTH_SUSPENDED_MESSAGE : ACCESS_MESSAGES[blocked] };
    if (!(await SubscriptionService.canActivateInvitedUser(organization_id))) return { error: LIMIT_MESSAGES.users };

    // Use the invitation up before creating anything: a second sign-up with the same link stops here.
    const claimed = await UserService.acceptInvitation(invite_token);
    if (!claimed.success) return { error: claimed.error || 'Convite inválido ou já utilizado.' };

    // 2. Create user in Supabase Auth
    const { data, error } = await supabase.auth.signUp({
        email,
        password,
        options: {
            data: userMetadata
        }
    });

    if (error) {
        await UserService.releaseInvitation(invite_token);
        return { error: 'Não foi possível concluir a autenticação.' };
    }

    if (data.user) {
        // 3. Create the profile in public.profiles using admin privileges
        const adminClient = createAdminClient();
        const storedRole = invitationRole(role) ?? 'vendedor';
        const { error: profileError } = await adminClient
            .from('profiles')
            .upsert({
                id: data.user.id,
                full_name: name,
                email,
                // Invitations made before the fix may say "sales".
                role: storedRole,
                roles: [storedRole],
                organization_id: organization_id,
                status: 'active',
                updated_at: new Date().toISOString()
            });

        if (profileError) {
            console.error('[LoginActions] profile creation during signup failed');
            await UserService.releaseInvitation(invite_token);
        } else {
            // The invitation may say which professional of the Agenda this person is.
            if (typeof professional_id === 'string' && professional_id) {
                await TeamService.linkProfessional(organization_id, data.user.id, professional_id).catch(() => null);
            }
        }
    }

    return { success: 'Conta criada! Verifique seu email ou faça login.' };
}

export async function logout() {
    const session = await getSession();
    session.destroy();
    
    const cookieStore = await cookies();
    cookieStore.delete('crm_access_token');
    cookieStore.delete('crm_provider_token');
    cookieStore.delete('crm_refresh_token');
    
    revalidatePath('/', 'layout');
}

export async function getSessionData() {
    const session = await getSession();
    if (session.isLoggedIn) {
        // A sign-in ended by a password reset, an archived person or a suspended company is cleared here,
        // so the login page does not send the person back to a dashboard that refuses them.
        const valid = await requireSessionContext({ allowOwnAgendaOnly: true, allowBillingOnly: true }).then(() => true).catch(() => false);
        if (!valid) {
            session.destroy();
            const cookieStore = await cookies();
            cookieStore.delete('crm_access_token');
            return { isLoggedIn: false, userId: undefined };
        }
    }
    return {
        isLoggedIn: !!session.isLoggedIn,
        userId: session.userId,
    };
}
