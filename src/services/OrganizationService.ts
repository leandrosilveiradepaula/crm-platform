import { createAdminClient } from '@/lib/supabase/admin';
import { createTtlCache } from '@/lib/ttl-cache';

export type OrganizationStatus = 'active' | 'suspended';

// A suspension reaches every open session within this time.
const statusCache = createTtlCache<OrganizationStatus>({ ttlMs: 15_000, maxEntries: 500 });

/**
 * Companies. The table is server-only; the operator script creates, suspends
 * and resumes. The application only asks whether a company may be used.
 */
export class OrganizationService {
    /** A company without a row counts as active (fixtures and companies from before the table). */
    static async status(organizationId: string): Promise<OrganizationStatus> {
        const cached = statusCache.get(organizationId);
        if (cached) return cached;
        const { data, error } = await createAdminClient().from('organizations').select('status').eq('id', organizationId).maybeSingle();
        if (error) throw new Error('Unauthorized: Organization unavailable');
        const status: OrganizationStatus = (data as { status?: string } | null)?.status === 'suspended' ? 'suspended' : 'active';
        statusCache.set(organizationId, status);
        return status;
    }

    static async isSuspended(organizationId: string): Promise<boolean> {
        return (await this.status(organizationId)) === 'suspended';
    }

    /** Test hook: forget what was cached. */
    static forget(organizationId?: string): void {
        if (organizationId) statusCache.delete(organizationId);
    }
}
