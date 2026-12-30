import { createAdminClient } from '@/lib/supabase/admin';
import { OrganizationService } from '@/services/OrganizationService';
import {
    isWaitingTooLongForContact, leadInactivityRule, leadStageLabel, resolveLeadFunnel, sanitizeLeadFunnelSettings, type LeadFunnel,
} from '@/config/lead-funnel';
import { LeadService } from './LeadService';
import { SettingsService } from './SettingsService';

/** Leads checked per organization and run; the rest wait for the next run. */
const BATCH = 500;

/**
 * The "no answer" rule of the lead funnel (Configurações → Funil). A lead in
 * an arrival stage whose latest conversation ends with a message from the
 * team or the assistant, unanswered for the configured days, moves to the
 * funnel's exit with the reason "Sem resposta". Leads without a conversation
 * are left alone: the CRM cannot tell whether they answered. When the person
 * writes again, the WhatsApp flow brings the lead back to the first column.
 * Every statement is keyed by organization: the admin client bypasses RLS.
 */
export class LeadInactivityService {
    static async run(organizationId: string, funnel?: LeadFunnel, now = Date.now()): Promise<{ moved: number }> {
        const resolved = funnel ?? resolveLeadFunnel(await SettingsService.getLeadFunnelSettings(organizationId));
        const rule = leadInactivityRule(resolved);
        if (!rule || !rule.watched.length) return { moved: 0 };
        const supabase = createAdminClient();
        const cutoff = new Date(now - rule.days * 86_400_000).toISOString();
        // Only leads that have stood still long enough can qualify.
        const { data: leads, error } = await supabase.from('leads').select('id,status')
            .eq('organization_id', organizationId).in('status', rule.watched).lte('created_at', cutoff)
            .order('created_at', { ascending: true }).limit(BATCH);
        if (error) throw new Error('Não foi possível carregar os leads.');

        let moved = 0;
        for (const lead of (leads || []) as { id: string; status: string }[]) {
            const { data: conversation } = await supabase.from('omnichannel_conversations').select('id')
                .eq('organization_id', organizationId).eq('lead_id', lead.id)
                .order('last_message_at', { ascending: false, nullsFirst: false }).limit(1).maybeSingle();
            const conversationId = (conversation as { id: string } | null)?.id;
            if (!conversationId) continue;
            const { data: last } = await supabase.from('omnichannel_messages').select('sender_type,created_at')
                .eq('organization_id', organizationId).eq('conversation_id', conversationId)
                .in('sender_type', ['contact', 'human', 'agent'])
                .order('created_at', { ascending: false }).limit(1).maybeSingle();
            const row = last as { sender_type: string; created_at: string } | null;
            if (!isWaitingTooLongForContact(row ? { senderType: row.sender_type, createdAt: row.created_at } : null, rule.days, now)) continue;

            const update = await supabase.from('leads').update({ status: rule.exitKey, lost_reason: rule.reason })
                .eq('id', lead.id).eq('organization_id', organizationId).eq('status', lead.status).select('id');
            if (update.error || !update.data?.length) continue;
            moved++;
            await LeadService.recordEvent(organizationId, lead.id, {
                kind: 'stage', fromStatus: lead.status, toStatus: rule.exitKey, lostReason: rule.reason, actorType: 'system',
            });
            await supabase.from('omnichannel_messages').insert([{
                organization_id: organizationId, conversation_id: conversationId, direction: 'outbound', sender_type: 'system',
                content: `Sem resposta do contato há ${rule.days} dias. O lead foi para ${leadStageLabel(resolved, rule.exitKey)}; se ele voltar a escrever, volta para o início.`,
            }]);
        }
        return { moved };
    }

    /** Every organization with the rule on; called by the scheduler. */
    static async runAll(now = Date.now()): Promise<{ organizations: number; moved: number }> {
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('app_settings').select('organization_id,value').eq('key', 'lead_funnel').limit(5000);
        if (error) throw new Error('Não foi possível carregar os funis.');
        const total = { organizations: 0, moved: 0 };
        const blocked = await OrganizationService.blockedIds(now);
        for (const row of (data || []) as { organization_id: string; value: unknown }[]) {
            if (blocked.has(row.organization_id)) continue;
            const funnel = resolveLeadFunnel(sanitizeLeadFunnelSettings(row.value));
            if (!leadInactivityRule(funnel)) continue;
            total.organizations++;
            try {
                total.moved += (await LeadInactivityService.run(row.organization_id, funnel, now)).moved;
            } catch {
                console.error('[LeadInactivityService] rule failed for one organization');
            }
        }
        return total;
    }
}
