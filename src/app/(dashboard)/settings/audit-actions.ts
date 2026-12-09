'use server';

import { createAdminClient } from '@/lib/supabase/admin';
import { requirePermission } from '@/lib/server-authorization';
import { isAuditUserId } from '../../../config/audit-labels';

export interface AuditLog {
    id: string;
    user: string;
    action: string;
    details: string;
    category: 'auth' | 'system' | 'security' | 'lead' | 'deal';
    timestamp: string;
    ip: string;
}

export async function getAuditLogs(): Promise<AuditLog[]> {
    const { organizationId } = await requirePermission('audit:view');
    const supabase = createAdminClient();

    try {
        const { data, error } = await supabase
            .from('audit_logs')
            .select('*')
            .eq('organization_id', organizationId)
            .order('created_at', { ascending: false });

        if (error) throw error;

        // Administrative records keep the user id: show the person's name instead.
        const ids = Array.from(new Set(((data || []) as { user_name?: unknown }[]).map((item) => String(item.user_name || '').trim()).filter(isAuditUserId)));
        const names = new Map<string, string>();
        if (ids.length) {
            const { data: people } = await supabase.from('profiles').select('id,full_name,email').eq('organization_id', organizationId).in('id', ids);
            for (const person of (people || []) as { id: string; full_name: string | null; email: string | null }[]) {
                names.set(person.id.toLowerCase(), person.full_name?.trim() || person.email?.trim() || 'Pessoa da equipe');
            }
        }
        const userLabel = (value: unknown) => {
            const raw = String(value || '').trim();
            if (isAuditUserId(raw)) return names.get(raw.toLowerCase()) ?? 'Pessoa removida';
            return !raw || /^system\/unknown$/i.test(raw) ? 'Sistema' : raw;
        };

        return data.map((item: any) => ({
            id: item.id,
            user: userLabel(item.user_name),
            action: item.action,
            details: item.details,
            category: item.category as any,
            timestamp: item.created_at,
            ip: item.ip_address || '0.0.0.0'
        }));
    } catch (error) {
        console.error('Error fetching audit logs:', error);
        return [];
    }
}

/**
 * Deprecated untrusted Server Action. A caller must never supply arbitrary
 * actor/action/IP entries in the security audit trail.
 * Real administrative requests write their own server-derived intent record.
 */
export async function createAuditLog(_log: Omit<AuditLog, 'id' | 'timestamp'>) {
    return { success: false, error: 'Forbidden: audit trail is server controlled' };
}
