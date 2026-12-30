import { SubscriptionService } from './SubscriptionService';
import { LIMIT_MESSAGES } from '@/config/subscription';
import { createAdminClient } from '@/lib/supabase/admin';
import { invitationRole } from '../lib/permission-matrix';
import {
    INVITATION_DAYS, keepsAnAdministrator, normalizeEmail, professionalIdInput, professionalOfUser, relinkProfessional,
    sanitizeMemberUpdate,
} from '../config/team';
import { teamRoleId } from '../config/team-roles';
import { SessionNoteService } from './SessionNoteService';
import { SchedulingService } from './SchedulingService';

export interface TeamMember {
    id: string;
    name: string;
    email: string;
    phone: string;
    /** Screen id of the role ("sales" for reception / seller). */
    role: string;
    active: boolean;
    /** Last sign-in, ISO; null when never signed in or unknown. */
    lastSignInAt: string | null;
    professionalId: string | null;
}

export interface TeamInvitation {
    id: string;
    email: string;
    role: string;
    professionalId: string | null;
    expiresAt: string;
    createdAt: string | null;
}

export interface TeamOverview {
    members: TeamMember[];
    invitations: TeamInvitation[];
    /** Professionals of the Agenda, to link a person to one. */
    professionals: Array<{ id: string; name: string }>;
}

type Result = { success: true } | { success: false; error: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Equipe: members, invitations and the link of each person to a professional
 * of the Agenda. The admin client bypasses RLS, so every statement is keyed by
 * organization; the server actions check `settings:manage_users` first.
 */
export class TeamService {
    static async overview(organizationId: string): Promise<TeamOverview> {
        const supabase = createAdminClient();
        const [{ data: profiles, error }, { data: invitations }, notes, scheduling] = await Promise.all([
            supabase.from('profiles').select('id,full_name,email,phone,role,status').eq('organization_id', organizationId).order('full_name'),
            supabase.from('invitations').select('id,email,role,professional_id,expires_at,created_at')
                .eq('organization_id', organizationId).eq('status', 'pending').gt('expires_at', new Date().toISOString())
                .order('created_at', { ascending: false }),
            SessionNoteService.settings(organizationId),
            SchedulingService.settings(organizationId).catch(() => null),
        ]);
        if (error) throw new Error('Não foi possível carregar a equipe.');
        const rows = (profiles || []) as Array<{ id: string; full_name: string | null; email: string | null; phone: string | null; role: string | null; status: string | null }>;
        // Last sign-in lives in Supabase Auth, one lookup per person (small teams).
        const signIns = await Promise.all(rows.map(async (row) => {
            const { data } = await supabase.auth.admin.getUserById(row.id).catch(() => ({ data: null }));
            return data?.user?.last_sign_in_at ?? null;
        }));
        return {
            members: rows.map((row, index) => ({
                id: row.id,
                name: row.full_name?.trim() || 'Sem nome',
                email: row.email || '',
                phone: row.phone || '',
                role: teamRoleId(row.role),
                active: row.status === 'active',
                lastSignInAt: signIns[index],
                professionalId: professionalOfUser(notes.professionalUsers, row.id),
            })),
            invitations: ((invitations || []) as Array<{ id: string; email: string; role: string; professional_id: string | null; expires_at: string; created_at: string | null }>)
                .map((row) => ({ id: row.id, email: row.email, role: teamRoleId(row.role), professionalId: row.professional_id, expiresAt: row.expires_at, createdAt: row.created_at })),
            professionals: (scheduling?.professionals ?? []).map((item) => ({ id: item.id, name: item.name })),
        };
    }

    private static async professionalExists(organizationId: string, professionalId: string): Promise<boolean> {
        const scheduling = await SchedulingService.settings(organizationId);
        return scheduling.professionals.some((item) => item.id === professionalId);
    }

    /** New invitation; an earlier pending one for the same e-mail is replaced. */
    static async invite(organizationId: string, invitedBy: string, input: { email: unknown; role: unknown; professionalId?: unknown }):
        Promise<{ success: true; inviteId: string } | { success: false; error: string }> {
        const email = normalizeEmail(input.email);
        if (!email) return { success: false, error: 'Confira o e-mail.' };
        const role = invitationRole(input.role);
        if (!role) return { success: false, error: 'Perfil de acesso inválido.' };
        const professionalId = professionalIdInput(input.professionalId);
        if (professionalId === undefined) return { success: false, error: 'Profissional inválido.' };
        if (professionalId && !(await TeamService.professionalExists(organizationId, professionalId))) {
            return { success: false, error: 'Profissional não encontrado na agenda.' };
        }
        const supabase = createAdminClient();
        const { data: existing } = await supabase.from('profiles').select('id').ilike('email', email.replace(/[\\%_]/g, (c) => '\\' + c)).limit(1);
        if (existing && existing.length) return { success: false, error: 'Este e-mail já tem acesso ao sistema.' };

        // The plan's people limit counts active people and pending invitations; a new invitation for the same e-mail replaces the old one.
        if (!(await SubscriptionService.canAddUser(organizationId, { replacingInvitationFor: email }))) return { success: false, error: LIMIT_MESSAGES.users };

        await supabase.from('invitations').update({ status: 'revoked', updated_at: new Date().toISOString() })
            .eq('organization_id', organizationId).eq('email', email).eq('status', 'pending');

        const expiresAt = new Date(Date.now() + INVITATION_DAYS * 24 * 60 * 60 * 1000).toISOString();
        const { data, error } = await supabase.from('invitations').insert({
            email, role, organization_id: organizationId, invited_by: invitedBy, expires_at: expiresAt, professional_id: professionalId,
        }).select('id').single();
        if (error || !data) return { success: false, error: 'Não foi possível criar o convite.' };
        return { success: true, inviteId: (data as { id: string }).id };
    }

    static async revokeInvitation(organizationId: string, invitationId: unknown): Promise<Result> {
        if (typeof invitationId !== 'string' || !UUID.test(invitationId)) return { success: false, error: 'Convite inválido.' };
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('invitations').update({ status: 'revoked', updated_at: new Date().toISOString() })
            .eq('id', invitationId).eq('organization_id', organizationId).eq('status', 'pending').select('id').maybeSingle();
        if (error || !data) return { success: false, error: 'Convite não encontrado.' };
        return { success: true };
    }

    private static async member(organizationId: string, userId: string) {
        const { data } = await createAdminClient().from('profiles').select('id,role,status').eq('id', userId).eq('organization_id', organizationId).maybeSingle();
        return data as { id: string; role: string | null; status: string | null } | null;
    }

    private static async otherActiveAdmins(organizationId: string, userId: string): Promise<number> {
        const { count } = await createAdminClient().from('profiles').select('id', { count: 'exact', head: true })
            .eq('organization_id', organizationId).eq('status', 'active').eq('role', 'admin').neq('id', userId);
        return count ?? 0;
    }

    /** Name, phone, role and the professional of the Agenda. Nobody changes their own role. */
    static async updateMember(organizationId: string, actorId: string, userId: unknown, input: { professionalId?: unknown } & Record<string, unknown>): Promise<Result> {
        if (typeof userId !== 'string' || !UUID.test(userId)) return { success: false, error: 'Pessoa inválida.' };
        const { professionalId: rawProfessional, ...fields } = input && typeof input === 'object' ? input : {};
        const parsed = sanitizeMemberUpdate(fields);
        if (!parsed.ok) return { success: false, error: parsed.error };
        const professionalId = rawProfessional === undefined ? undefined : professionalIdInput(rawProfessional);
        if (rawProfessional !== undefined && professionalId === undefined) return { success: false, error: 'Profissional inválido.' };

        const current = await TeamService.member(organizationId, userId);
        if (!current) return { success: false, error: 'Pessoa não encontrada.' };
        const update = parsed.value;
        if (update.role && update.role !== current.role) {
            if (userId.toLowerCase() === actorId.toLowerCase()) return { success: false, error: 'Você não pode mudar o seu próprio perfil de acesso.' };
            const others = await TeamService.otherActiveAdmins(organizationId, userId);
            if (!keepsAnAdministrator({ currentRole: current.role, currentStatus: current.status, nextRole: update.role, nextActive: current.status === 'active', otherActiveAdmins: others })) {
                return { success: false, error: 'A equipe precisa de pelo menos um administrador ativo.' };
            }
        }
        if (professionalId && !(await TeamService.professionalExists(organizationId, professionalId))) {
            return { success: false, error: 'Profissional não encontrado na agenda.' };
        }

        const supabase = createAdminClient();
        if (Object.keys(update).length) {
            const { data, error } = await supabase.from('profiles')
                .update({ ...update, ...(update.role ? { roles: [update.role] } : {}), updated_at: new Date().toISOString() })
                .eq('id', userId).eq('organization_id', organizationId).select('id').maybeSingle();
            if (error || !data) return { success: false, error: 'Não foi possível salvar.' };
        }
        if (professionalId !== undefined) {
            const linked = await TeamService.linkProfessional(organizationId, userId, professionalId);
            if (!linked.success) return linked;
        }
        return { success: true };
    }

    static async linkProfessional(organizationId: string, userId: string, professionalId: string | null): Promise<Result> {
        const settings = await SessionNoteService.settings(organizationId);
        const saved = await SessionNoteService.saveSettings(organizationId, {
            ...settings, professionalUsers: relinkProfessional(settings.professionalUsers, userId, professionalId),
        });
        return saved.success ? { success: true } : { success: false, error: 'Salvo, mas não foi possível ligar à agenda. Tente de novo.' };
    }

    /** Turn access off or back on. Nothing is deleted; history stays. */
    static async setActive(organizationId: string, actorId: string, userId: unknown, active: boolean, transferTo?: unknown): Promise<Result> {
        if (typeof userId !== 'string' || !UUID.test(userId)) return { success: false, error: 'Pessoa inválida.' };
        if (!active && userId.toLowerCase() === actorId.toLowerCase()) return { success: false, error: 'Você não pode desativar o seu próprio acesso.' };
        const current = await TeamService.member(organizationId, userId);
        if (!current) return { success: false, error: 'Pessoa não encontrada.' };
        if (active && current.status !== 'active' && !(await SubscriptionService.canAddUser(organizationId))) return { success: false, error: LIMIT_MESSAGES.users };
        if (!active) {
            const others = await TeamService.otherActiveAdmins(organizationId, userId);
            if (!keepsAnAdministrator({ currentRole: current.role, currentStatus: current.status, nextRole: current.role, nextActive: false, otherActiveAdmins: others })) {
                return { success: false, error: 'A equipe precisa de pelo menos um administrador ativo.' };
            }
            // Commercial layout: open deals may move to someone active first.
            if (typeof transferTo === 'string' && UUID.test(transferTo) && transferTo !== userId) {
                const supabase = createAdminClient();
                const { data: owner } = await supabase.from('profiles').select('id').eq('id', transferTo)
                    .eq('organization_id', organizationId).eq('status', 'active').maybeSingle();
                if (!owner) return { success: false, error: 'Escolha uma pessoa ativa para receber os negócios.' };
                const { error: moveError } = await supabase.from('deals').update({ owner_id: transferTo })
                    .eq('owner_id', userId).eq('organization_id', organizationId);
                if (moveError) return { success: false, error: 'Não foi possível transferir os negócios.' };
            }
        }
        const { data, error } = await createAdminClient().from('profiles')
            .update({ status: active ? 'active' : 'inactive', updated_at: new Date().toISOString() })
            .eq('id', userId).eq('organization_id', organizationId).select('id').maybeSingle();
        if (error || !data) return { success: false, error: 'Não foi possível salvar.' };
        return { success: true };
    }
}
