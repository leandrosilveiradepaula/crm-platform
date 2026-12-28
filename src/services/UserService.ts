import { createAdminClient } from '@/lib/supabase/admin';

export class UserService {
    static async getUserProfile(userId: string, organizationId: string) {
        const supabase = createAdminClient();
        const { data, error } = await supabase
            .from('profiles')
            .select('*')
            .eq('id', userId)
            .eq('organization_id', organizationId)
            .single();

        if (error) return { success: false, error: 'Não foi possível carregar o usuário.' };
        return { success: true, data };
    }

    // The Server Action's TypeScript argument is NOT runtime validation.
    // A caller can send arbitrary JSON keys. NEVER spread that object into a
    // service_role write (otherwise role, status and org can be escalated).
    static async updateMyProfile(userId: string, organizationId: string, data: { full_name?: string; phone?: string }) {
        if (!data || typeof data !== 'object' || Array.isArray(data) ||
            Object.keys(data).some(key => key !== 'full_name' && key !== 'phone') ||
            (data.full_name !== undefined && (typeof data.full_name !== 'string' || data.full_name.length > 160)) ||
            (data.phone !== undefined && (typeof data.phone !== 'string' || data.phone.length > 60))) {
            return { success: false, error: 'Campos inválidos para atualização do perfil.' };
        }
        const safeUpdates: { full_name?: string; phone?: string; updated_at: string } = {
            updated_at: new Date().toISOString(),
        };
        if (data.full_name !== undefined) safeUpdates.full_name = data.full_name;
        if (data.phone !== undefined) safeUpdates.phone = data.phone;
        const supabase = createAdminClient();
        const { error } = await supabase
            .from('profiles')
            .update(safeUpdates)
            .eq('id', userId)
            .eq('organization_id', organizationId);

        if (error) return { success: false, error: 'Não foi possível atualizar o perfil.' };
        return { success: true };
    }

    static async validateInvitation(inviteId: string) {
        const supabase = createAdminClient();
        
        const { data, error } = await supabase
            .from('invitations')
            .select('*')
            .eq('id', inviteId)
            .eq('status', 'pending')
            .single();

        if (error || !data) {
            return { success: false, error: 'Convite inválido ou não encontrado.' };
        }

        if (new Date(data.expires_at) < new Date()) {
            return { success: false, error: 'Este convite expirou.' };
        }

        return { success: true, data };
    }

    /**
     * Uses the invitation up in one statement: only a pending, unexpired
     * invitation changes, so two sign-ups with the same link cannot both win.
     */
    static async acceptInvitation(inviteId: string) {
        const supabase = createAdminClient();
        const now = new Date().toISOString();

        const { data, error } = await supabase
            .from('invitations')
            .update({ status: 'accepted', updated_at: now })
            .eq('id', inviteId)
            .eq('status', 'pending')
            .gt('expires_at', now)
            .select('id');

        if (error) return { success: false, error: 'Não foi possível aceitar o convite.' };
        if (!data || data.length !== 1) return { success: false, error: 'Convite inválido ou já utilizado.' };
        return { success: true };
    }

    /** Gives back an invitation this same request used up, when the account could not be created. */
    static async releaseInvitation(inviteId: string) {
        const supabase = createAdminClient();
        const { error } = await supabase
            .from('invitations')
            .update({ status: 'pending', updated_at: new Date().toISOString() })
            .eq('id', inviteId)
            .eq('status', 'accepted');
        return { success: !error };
    }
}
