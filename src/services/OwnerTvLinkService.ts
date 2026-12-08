import { createHash, randomBytes } from 'node:crypto';
import { createAdminClient } from '@/lib/supabase/admin';
import { OWNER_TV_LINK_KEY, OWNER_TV_TOKEN } from '../config/owner-dashboard';

/**
 * Link of the Painel da TV that opens without signing in, so the TV does not
 * fall to the login when the 12-hour session ends. Only a hash of the token is
 * kept; the token itself is shown once, when created. Creating again replaces
 * it (the old link stops working); removing turns it off.
 */
export interface OwnerTvLinkView { active: boolean; createdAt: string | null }

const hashOf = (token: string) => createHash('sha256').update(token).digest('hex');

export class OwnerTvLinkService {
    static async view(organizationId: string): Promise<OwnerTvLinkView> {
        const supabase = createAdminClient();
        const { data } = await supabase.from('app_settings').select('value')
            .eq('organization_id', organizationId).eq('key', OWNER_TV_LINK_KEY).maybeSingle();
        const value = (data?.value ?? null) as { tokenHash?: unknown; createdAt?: unknown } | null;
        const active = typeof value?.tokenHash === 'string' && value.tokenHash.length === 64;
        return { active, createdAt: active && typeof value?.createdAt === 'string' ? value.createdAt : null };
    }

    /** A new link (the previous one stops working). Returns the token, shown only now. */
    static async create(organizationId: string): Promise<{ token: string; view: OwnerTvLinkView }> {
        const token = randomBytes(24).toString('hex');
        const createdAt = new Date().toISOString();
        const supabase = createAdminClient();
        const { error } = await supabase.from('app_settings').upsert({
            key: OWNER_TV_LINK_KEY,
            value: { tokenHash: hashOf(token), createdAt },
            organization_id: organizationId,
            updated_at: createdAt,
        }, { onConflict: 'organization_id,key' });
        if (error) throw new Error('save');
        return { token, view: { active: true, createdAt } };
    }

    static async remove(organizationId: string): Promise<void> {
        const supabase = createAdminClient();
        const { error } = await supabase.from('app_settings').delete()
            .eq('organization_id', organizationId).eq('key', OWNER_TV_LINK_KEY);
        if (error) throw new Error('remove');
    }

    /** The organization a TV link belongs to; null for an unknown or turned-off link. */
    static async organizationOf(token: unknown): Promise<string | null> {
        if (typeof token !== 'string' || !OWNER_TV_TOKEN.test(token)) return null;
        const supabase = createAdminClient();
        const { data } = await supabase.from('app_settings').select('organization_id')
            .eq('key', OWNER_TV_LINK_KEY).eq('value->>tokenHash', hashOf(token)).limit(1).maybeSingle();
        return typeof data?.organization_id === 'string' ? data.organization_id : null;
    }
}
