import { createHash } from 'node:crypto';
import { createAdminClient } from '@/lib/supabase/admin';
import { localMonth, monthBounds, previousMonth } from '@/config/patient-survey';
import { summarizeWhatsAppCharges, type WhatsAppChargeRow, type WhatsAppMonthUsage } from '@/config/whatsapp-usage';
import type { WhatsAppPricing } from '@/config/whatsapp';

const PAGE = 1000;
const MAX_ROWS = 100_000;

/** How many WhatsApp messages went through, and what Meta said it charged. Server-only; callers check the session. */
export class WhatsAppUsageService {
    /** One priced message; a repeated delivery receipt changes nothing. Meta's ID can carry the number: only its hash is kept. */
    static async record(organizationId: string, messageId: string, pricing: WhatsAppPricing, at?: string): Promise<void> {
        await createAdminClient().from('whatsapp_message_charges').upsert({
            organization_id: organizationId, message_hash: createHash('sha256').update(messageId).digest('hex'), category: pricing.category,
            pricing_type: pricing.type, subtype: pricing.subtype, ...(at ? { occurred_at: at } : {}),
        }, { onConflict: 'organization_id,message_hash', ignoreDuplicates: true });
    }

    /** The current and the previous month, in the clinic's time zone. */
    static async lastTwoMonths(organizationId: string, timeZone: string, now = Date.now()): Promise<WhatsAppMonthUsage[]> {
        const current = localMonth(now, timeZone);
        return Promise.all([current, previousMonth(current)].map((month) => WhatsAppUsageService.month(organizationId, month, timeZone)));
    }

    static async month(organizationId: string, month: string, timeZone: string): Promise<WhatsAppMonthUsage> {
        const { from, to } = monthBounds(month, timeZone);
        const supabase = createAdminClient();
        const messages = () => supabase.from('omnichannel_messages')
            .select('id,omnichannel_conversations!inner(channel,is_simulated)', { count: 'exact', head: true })
            .eq('organization_id', organizationId).gte('created_at', from).lt('created_at', to)
            .eq('omnichannel_conversations.channel', 'whatsapp').eq('omnichannel_conversations.is_simulated', false);
        const [received, sent] = await Promise.all([
            messages().eq('direction', 'inbound'),
            // Internal notes and the CRM's own lines in a conversation never leave the CRM.
            messages().eq('direction', 'outbound').in('sender_type', ['agent', 'human']),
        ]);
        if (received.error || sent.error) throw new Error('Não foi possível contar as mensagens.');

        const rows: WhatsAppChargeRow[] = [];
        for (let start = 0; start < MAX_ROWS; start += PAGE) {
            const { data, error } = await supabase.from('whatsapp_message_charges').select('category,pricing_type,subtype')
                .eq('organization_id', organizationId).gte('occurred_at', from).lt('occurred_at', to)
                .order('occurred_at', { ascending: true }).order('message_hash', { ascending: true }).range(start, start + PAGE - 1);
            if (error) throw new Error('Não foi possível contar as mensagens cobradas.');
            rows.push(...((data || []) as WhatsAppChargeRow[]));
            if (!data || data.length < PAGE) break;
        }
        return { month, sent: sent.count ?? 0, received: received.count ?? 0, ...summarizeWhatsAppCharges(rows) };
    }
}
