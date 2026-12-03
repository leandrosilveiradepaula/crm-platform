import { createAdminClient } from '@/lib/supabase/admin';
import { INBOX_TEAM_QUEUE } from '@/config/service-inbox';
import { LeadService } from '@/services/LeadService';
import { SchedulingService } from '@/services/SchedulingService';
import {
    computeServiceStats, serviceStatsCutoff, type ServiceStats, type ServiceStatsPeriod, type StatsAppointmentRow, type StatsConversationRow, type StatsMessageRow,
} from '@/config/service-stats';

const CONVERSATION_LIMIT = 2000;
const MESSAGE_PAGE = 1000;
const MESSAGE_LIMIT = 20_000;
const CHUNK = 150;

/**
 * Rows for the service statistics. The admin client bypasses RLS, so every
 * statement filters by the caller's organization.
 */
export class ServiceStatsService {
    static async load(organizationId: string, period: ServiceStatsPeriod, now = Date.now()): Promise<ServiceStats & { partial: boolean }> {
        const supabase = createAdminClient();
        const since = new Date(serviceStatsCutoff(period, now)).toISOString();
        // Messages a little before the period tell whether an open conversation waits for the team.
        const messagesSince = new Date(serviceStatsCutoff(period, now) - 2 * 24 * 3_600_000).toISOString();

        const { data: conversationRows, error } = await supabase.from('omnichannel_conversations')
            .select('id,status,handled_by,assigned_to,queue,channel,created_at,closed_at')
            .eq('organization_id', organizationId)
            .or(`created_at.gte.${since},last_message_at.gte.${since},closed_at.gte.${since},status.neq.closed`)
            .order('created_at', { ascending: false })
            .limit(CONVERSATION_LIMIT);
        if (error) throw new Error('Não foi possível carregar as conversas.');
        // Conversations of the team's own phones are not customer service.
        const conversations = ((conversationRows || []) as StatsConversationRow[]).filter((row) => row.queue !== INBOX_TEAM_QUEUE);
        let partial = conversations.length >= CONVERSATION_LIMIT;

        const messages: StatsMessageRow[] = [];
        const ids = conversations.map((row) => row.id);
        for (let start = 0; start < ids.length && messages.length < MESSAGE_LIMIT; start += CHUNK) {
            const chunk = ids.slice(start, start + CHUNK);
            for (let page = 0; messages.length < MESSAGE_LIMIT; page += 1) {
                const { data, error: messageError } = await supabase.from('omnichannel_messages')
                    .select('conversation_id,sender_type,sender_id,created_at')
                    .eq('organization_id', organizationId).in('conversation_id', chunk).gte('created_at', messagesSince)
                    .order('created_at', { ascending: true }).range(page * MESSAGE_PAGE, page * MESSAGE_PAGE + MESSAGE_PAGE - 1);
                if (messageError) throw new Error('Não foi possível carregar as mensagens.');
                const rows = (data || []) as StatsMessageRow[];
                messages.push(...rows);
                if (rows.length < MESSAGE_PAGE) break;
            }
        }
        if (messages.length >= MESSAGE_LIMIT) partial = true;

        const { data: appointmentRows } = await supabase.from('appointments')
            .select('booked_by_type,status,attendance,created_at')
            .eq('organization_id', organizationId).gte('created_at', since).limit(5000);

        const [members, scheduling] = await Promise.all([
            LeadService.getMembers(organizationId).catch(() => []),
            SchedulingService.settings(organizationId).catch(() => null),
        ]);

        return {
            ...computeServiceStats({
                period, now, timeZone: scheduling?.timeZone || 'America/Sao_Paulo',
                conversations, messages, appointments: (appointmentRows || []) as StatsAppointmentRow[], members,
            }),
            partial,
        };
    }
}
