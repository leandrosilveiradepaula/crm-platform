import { createAdminClient } from '@/lib/supabase/admin';
import { Lead, LeadTask } from '@/types/lead';
import { normalizeCasing, normalizeTaxId, normalizePhone, normalizeZip } from '@/lib/string-utils';
import { phoneSearchFragment, samePhone } from '@/lib/phone-match';
import type { LeadEvent, LeadEventActor, LeadEventKind, LeadMember } from '@/config/lead-journey';

type LeadEventInput = {
    kind: LeadEventKind; fromStatus?: string | null; toStatus?: string | null; lostReason?: string | null;
    ownerId?: string | null; actorType?: LeadEventActor; actorId?: string | null;
};

/** Fields the conversion may copy onto the lead; never identity or tenant columns. */
export interface LeadDataExport {
    exportedAt: string;
    lead: Record<string, unknown>;
    history: unknown[];
    tasks: unknown[];
    appointments: unknown[];
    /** Fixed weekly times of the person. */
    weeklyTimes: unknown[];
    waitlist: unknown[];
    teamMessages: unknown[];
    conversations: Array<Record<string, unknown> & { messages: unknown[] }>;
    linked: { deals: number; proposals: number };
    /** Anotações de atendimento (text, date, professional), added by the export action. */
    sessionNotes?: unknown[];
    /** Pesquisa de satisfação: answers, comments and whether the person asked not to get surveys. */
    satisfactionSurveys?: { optedOut: boolean; surveys: unknown[] };
}

/** Complete action export, including the optional individual payment preference. */
export type LeadDataExportWithPaymentPreference = LeadDataExport & { monthlyDueDayPreference: number | null; appointmentPriceHistory: unknown[] };

export type PhoneMatch = Pick<Lead, 'id' | 'contact_name' | 'company' | 'phone' | 'status' | 'source' | 'created_at'>;

const CONVERSION_FIELDS = [
    'company', 'contact_name', 'email', 'phone', 'cnpj', 'ie', 'zip', 'street', 'number', 'complement',
    'neighborhood', 'city', 'state', 'interest',
] as const;

export class LeadService {
    static async getLeads(userId: string, organizationId: string) {
        const supabase = createAdminClient();
        const { data, error } = await supabase
            .from('leads')
            .select('*')
            .eq('organization_id', organizationId)
            .order('created_at', { ascending: false });

        if (error) throw new Error('Não foi possível carregar os leads.');
        return data as Lead[];
    }

    /** Temperature and tags only; throws with the database message (a missing column names it). */
    static async updateQualifiers(organizationId: string, leadId: string, patch: Partial<Pick<Lead, 'temperature' | 'tags'>>) {
        const supabase = createAdminClient();
        const clean: Record<string, unknown> = {};
        if (Object.prototype.hasOwnProperty.call(patch, 'temperature')) clean.temperature = patch.temperature ?? null;
        if (Object.prototype.hasOwnProperty.call(patch, 'tags')) clean.tags = patch.tags ?? [];
        const { data, error } = await supabase.from('leads').update(clean).eq('id', leadId).eq('organization_id', organizationId).select('id');
        if (error) throw new Error(`${error.code || ''} ${error.message || ''}`.trim());
        if (!data?.length) throw new Error('Lead não encontrado.');
    }

    /** Current tags of these leads of the organization. */
    static async tagsOf(organizationId: string, ids: string[]): Promise<Map<string, unknown>> {
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('leads').select('id,tags').eq('organization_id', organizationId).in('id', ids);
        if (error) throw new Error(`${error.code || ''} ${error.message || ''}`.trim());
        return new Map(((data || []) as { id: string; tags: unknown }[]).map((row) => [row.id, row.tags]));
    }

    /** Name, company or phone match; at most eight, most recent first. */
    static async searchPeople(organizationId: string, term: string, digits: string | null) {
        const supabase = createAdminClient();
        const like = `%${term}%`;
        const filters = [`contact_name.ilike.${like}`, `company.ilike.${like}`];
        // Phones are stored formatted, e.g. (11) 98765-4321: digits may have punctuation between them.
        if (digits) filters.push(`phone.ilike.%${digits.split('').join('%')}%`);
        const { data, error } = await supabase
            .from('leads')
            .select('id, contact_name, company, phone, status')
            .eq('organization_id', organizationId)
            .or(filters.join(','))
            .order('created_at', { ascending: false })
            .limit(8);
        if (error) return [];
        return (data || []).map(row => ({
            id: row.id as string,
            name: (row.contact_name || row.company || 'Sem nome') as string,
            phone: (row.phone as string | null) ?? null,
            status: (row.status as string) || '',
        }));
    }

    static async createLead(userId: string, organizationId: string, lead: Partial<Lead>) {
        const supabase = createAdminClient();
        if (lead.owner_id) await LeadService.assertMember(organizationId, lead.owner_id);
        const normalizedLead = {
            ...lead,
            company: normalizeCasing(lead.company, 'name'),
            contact_name: normalizeCasing(lead.contact_name, 'name'),
            cnpj: normalizeTaxId(lead.cnpj),
            phone: normalizePhone(lead.phone),
            street: normalizeCasing(lead.street, 'address'),
            neighborhood: normalizeCasing(lead.neighborhood, 'address'),
            city: normalizeCasing(lead.city, 'address'),
            state: normalizeCasing(lead.state, 'address'),
            zip: normalizeZip(lead.zip),
            interest: normalizeCasing(lead.interest, 'name'),
            organization_id: organizationId
        };
        const { data, error } = await supabase
            .from('leads')
            .insert([normalizedLead])
            .select()
            .single();

        if (error) throw new Error('Não foi possível salvar o lead.');
        await LeadService.recordEvent(organizationId, data.id, { kind: 'created', toStatus: data.status, actorId: userId });
        return data;
    }

    /**
     * A lead created by an integration (lead ads, WhatsApp). The external
     * reference makes a repeated delivery a no-op instead of a second lead.
     */
    static async createIntegrationLead(organizationId: string, lead: Partial<Lead>, externalRef: string): Promise<'created' | 'duplicate' | 'failed'> {
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('leads')
            .insert([{ ...lead, organization_id: organizationId, external_ref: externalRef }])
            .select('id,status').single();
        if (error) return error.code === '23505' ? 'duplicate' : 'failed';
        await LeadService.recordEvent(organizationId, data.id, { kind: 'created', toStatus: data.status, actorType: 'integration' });
        return 'created';
    }

    /**
     * Leads of the organization with the same phone, newest first. Two people
     * may share a number (a parent booking for a child), so callers warn or
     * link; nothing here blocks a second lead.
     */
    static async findByPhone(organizationId: string, phone: string | null | undefined, excludeId: string | null = null): Promise<PhoneMatch[]> {
        const fragment = phoneSearchFragment(phone);
        if (!fragment) return [];
        const supabase = createAdminClient();
        let query = supabase.from('leads').select('id,contact_name,company,phone,status,source,created_at')
            .eq('organization_id', organizationId).ilike('phone', `%${fragment}%`)
            .order('created_at', { ascending: false }).limit(200);
        if (excludeId) query = query.neq('id', excludeId);
        const { data, error } = await query;
        if (error) throw new Error('Não foi possível conferir o telefone.');
        return ((data || []) as PhoneMatch[]).filter((row) => samePhone(row.phone, phone));
    }

    /** The lead's most recent conversation in the service inbox, if any. */
    static async latestConversationId(organizationId: string, leadId: string): Promise<string | null> {
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('omnichannel_conversations').select('id')
            .eq('organization_id', organizationId).eq('lead_id', leadId)
            .order('last_message_at', { ascending: false, nullsFirst: false }).limit(1).maybeSingle();
        if (error) return null;
        return (data as { id: string } | null)?.id ?? null;
    }

    static async updateLead(userId: string, id: string, organizationId: string, updates: Partial<Lead>) {
        const supabase = createAdminClient();
        // Tenant and identity columns never come from the caller.
        const { id: _id, organization_id: _org, created_at: _created, ...rest } = updates;
        void _id; void _org; void _created;
        const normalizedUpdates: Partial<Lead> = { ...rest };
        const touchesStage = Object.prototype.hasOwnProperty.call(rest, 'status');
        const touchesOwner = Object.prototype.hasOwnProperty.call(rest, 'owner_id');
        if (touchesOwner && rest.owner_id) await LeadService.assertMember(organizationId, rest.owner_id);
        const before = touchesStage || touchesOwner ? await LeadService.current(organizationId, id) : null;
        if (updates.company) normalizedUpdates.company = normalizeCasing(updates.company, 'name');
        if (updates.contact_name) normalizedUpdates.contact_name = normalizeCasing(updates.contact_name, 'name');
        if (updates.cnpj) normalizedUpdates.cnpj = normalizeTaxId(updates.cnpj);
        if (updates.phone) normalizedUpdates.phone = normalizePhone(updates.phone);
        if (updates.street) normalizedUpdates.street = normalizeCasing(updates.street, 'address');
        if (updates.neighborhood) normalizedUpdates.neighborhood = normalizeCasing(updates.neighborhood, 'address');
        if (updates.city) normalizedUpdates.city = normalizeCasing(updates.city, 'address');
        if (updates.state) normalizedUpdates.state = normalizeCasing(updates.state, 'address');
        if (updates.zip) normalizedUpdates.zip = normalizeZip(updates.zip);
        if (updates.interest) normalizedUpdates.interest = normalizeCasing(updates.interest, 'name');

        const { error } = await supabase
            .from('leads')
            .update(normalizedUpdates)
            .eq('id', id)
            .eq('organization_id', organizationId);
        if (error) throw new Error('Não foi possível atualizar o lead.');
        if (before && touchesStage && rest.status && rest.status !== before.status) {
            await LeadService.recordEvent(organizationId, id, {
                kind: 'stage', fromStatus: before.status, toStatus: rest.status, lostReason: rest.lost_reason ?? null, actorId: userId,
            });
        }
        if (before && touchesOwner && (rest.owner_id || null) !== (before.owner_id || null)) {
            await LeadService.recordEvent(organizationId, id, { kind: 'owner', ownerId: rest.owner_id || null, actorId: userId });
        }
        return true;
    }

    // ── Journey history and owner ───────────────────────────────────────────

    private static async current(organizationId: string, leadId: string): Promise<{ status: string; owner_id: string | null }> {
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('leads').select('status,owner_id')
            .eq('id', leadId).eq('organization_id', organizationId).maybeSingle();
        if (error || !data) throw new Error('Lead não encontrado.');
        return data as { status: string; owner_id: string | null };
    }

    /** Throws unless the user is an active member of the organization. */
    private static async assertMember(organizationId: string, memberId: string) {
        const supabase = createAdminClient();
        const { data } = await supabase.from('profiles').select('id')
            .eq('id', memberId).eq('organization_id', organizationId).eq('status', 'active').maybeSingle();
        if (!data) throw new Error('Responsável inválido.');
    }

    /** History must not block the change itself; a failed write is logged without data. */
    static async recordEvent(organizationId: string, leadId: string, event: LeadEventInput) {
        const supabase = createAdminClient();
        const { error } = await supabase.from('lead_events').insert([{
            organization_id: organizationId, lead_id: leadId, kind: event.kind,
            from_status: event.fromStatus ?? null, to_status: event.toStatus ?? null, lost_reason: event.lostReason ?? null,
            owner_id: event.ownerId ?? null, actor_type: event.actorType ?? 'user', actor_id: event.actorId ?? null,
        }]);
        if (error) console.error('[LeadService] lead event not recorded');
    }

    static async getLeadEvents(organizationId: string, leadId: string): Promise<LeadEvent[]> {
        await LeadService.assertLeadInOrganization(organizationId, leadId);
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('lead_events')
            .select('id,kind,from_status,to_status,lost_reason,owner_id,actor_type,actor_id,created_at')
            .eq('organization_id', organizationId).eq('lead_id', leadId)
            .order('created_at', { ascending: false }).limit(200);
        if (error) throw new Error('Não foi possível carregar o histórico do lead.');
        type Row = { id: string; kind: LeadEventKind; from_status: string | null; to_status: string | null; lost_reason: string | null; owner_id: string | null; actor_type: LeadEventActor; actor_id: string | null; created_at: string };
        const rows = (data || []) as Row[];
        const ids = Array.from(new Set(rows.flatMap((row) => [row.owner_id, row.actor_id]).filter((id): id is string => !!id)));
        const names = new Map<string, string>();
        if (ids.length) {
            const { data: people } = await supabase.from('profiles').select('id,full_name').eq('organization_id', organizationId).in('id', ids);
            for (const person of (people || []) as Array<{ id: string; full_name: string | null }>) names.set(person.id, person.full_name || 'Usuário');
        }
        return rows.map((row) => ({
            id: row.id, kind: row.kind, fromStatus: row.from_status, toStatus: row.to_status, lostReason: row.lost_reason,
            ownerName: row.owner_id ? names.get(row.owner_id) || 'Usuário removido' : null,
            actorType: row.actor_type, actorName: row.actor_id ? names.get(row.actor_id) || null : null,
            createdAt: row.created_at,
        }));
    }

    /** Active members who can own leads. */
    static async getMembers(organizationId: string): Promise<LeadMember[]> {
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('profiles').select('id,full_name,email')
            .eq('organization_id', organizationId).eq('status', 'active').order('full_name', { ascending: true }).limit(500);
        if (error) throw new Error('Não foi possível carregar a equipe.');
        return ((data || []) as Array<{ id: string; full_name: string | null; email: string | null }>)
            .map((row) => ({ id: row.id, name: row.full_name?.trim() || row.email?.split('@')[0] || 'Usuário' }));
    }

    /**
     * Rows for the day overview: every lead of the organization (paged up to
     * 5,000) and the latest stage changes, to tell how long each one has
     * been in its stage.
     */
    /** The few lead fields the conversation side panel shows, inside the organization. */
    /** Latest messages of the lead's conversations (team notes included), for the lead's timeline. */
    static async timelineMessages(organizationId: string, leadId: string, limit: number) {
        const supabase = createAdminClient();
        const { data: conversations, error } = await supabase.from('omnichannel_conversations').select('id')
            .eq('organization_id', organizationId).eq('lead_id', leadId).limit(20);
        if (error) throw new Error('Não foi possível carregar a conversa.');
        const ids = ((conversations || []) as { id: string }[]).map((row) => row.id);
        if (!ids.length) return [];
        const { data, error: messagesError } = await supabase.from('omnichannel_messages').select('id,sender_type,content,created_at')
            .eq('organization_id', organizationId).in('conversation_id', ids).neq('sender_type', 'system')
            .order('created_at', { ascending: false }).limit(limit);
        if (messagesError) throw new Error('Não foi possível carregar a conversa.');
        return (data || []) as Array<{ id: string; sender_type: string; content: string | null; created_at: string }>;
    }

    static async getLeadProfile(organizationId: string, leadId: string) {
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('leads')
            .select('id,status,source,origin,utm_campaign,unit,interest,owner,owner_id')
            .eq('organization_id', organizationId).eq('id', leadId).maybeSingle();
        if (error) throw new Error('Não foi possível carregar a ficha.');
        return data as Pick<Lead, 'id' | 'status' | 'source' | 'origin' | 'utm_campaign' | 'unit' | 'interest' | 'owner' | 'owner_id'> | null;
    }

    /** Stage changes (lead and time) of the organization, newest first, for the journey board. */
    static async getStageMoves(organizationId: string) {
        const supabase = createAdminClient();
        const page = 1000, cap = 5000;
        const events: Array<{ lead_id: string; created_at: string }> = [];
        for (let from = 0; from < cap; from += page) {
            const { data, error } = await supabase.from('lead_events').select('lead_id,created_at')
                .eq('organization_id', organizationId).eq('kind', 'stage').order('created_at', { ascending: false }).range(from, from + page - 1);
            if (error) throw new Error('Não foi possível carregar a jornada.');
            events.push(...((data || []) as typeof events));
            if (!data || data.length < page) break;
        }
        return events;
    }

    /** Display names of some leads (contact or company), for the indicators. */
    static async namesOf(organizationId: string, ids: string[]): Promise<Map<string, string>> {
        const supabase = createAdminClient();
        const names = new Map<string, string>();
        for (let index = 0; index < ids.length; index += 200) {
            const { data, error } = await supabase.from('leads').select('id,contact_name,company')
                .eq('organization_id', organizationId).in('id', ids.slice(index, index + 200));
            if (error) throw new Error('Não foi possível carregar os nomes.');
            for (const lead of (data || []) as { id: string; contact_name: string | null; company: string | null }[]) {
                names.set(lead.id, lead.contact_name?.trim() || lead.company?.trim() || 'Paciente');
            }
        }
        return names;
    }

    /**
     * People moved to a closed stage ("Encerrado / alta") since `since` and
     * still there, with the reason recorded on the record.
     */
    static async endedSince(organizationId: string, closedKeys: string[], since: string): Promise<Array<{ id: string; reason: string | null }>> {
        if (!closedKeys.length) return [];
        const supabase = createAdminClient();
        const ids = new Set<string>();
        for (let from = 0; from < 5000; from += 1000) {
            const { data, error } = await supabase.from('lead_events').select('lead_id')
                .eq('organization_id', organizationId).eq('kind', 'stage').in('to_status', closedKeys).gte('created_at', since)
                .order('created_at', { ascending: false }).range(from, from + 999);
            if (error) throw new Error('Não foi possível carregar as saídas.');
            for (const row of (data || []) as { lead_id: string }[]) ids.add(row.lead_id);
            if (!data || data.length < 1000) break;
        }
        const list = Array.from(ids);
        const result: Array<{ id: string; reason: string | null }> = [];
        for (let index = 0; index < list.length; index += 200) {
            const { data, error } = await supabase.from('leads').select('id,lost_reason')
                .eq('organization_id', organizationId).in('id', list.slice(index, index + 200)).in('status', closedKeys);
            if (error) throw new Error('Não foi possível carregar as saídas.');
            result.push(...((data || []) as { id: string; lost_reason: string | null }[]).map((row) => ({ id: row.id, reason: row.lost_reason })));
        }
        return result;
    }

    static async getTodayJourneyRows(organizationId: string) {
        const supabase = createAdminClient();
        const page = 1000, cap = 5000;
        const leads: Array<{ id: string; status: string; source: string | null; created_at: string; contact_name: string | null; company: string | null }> = [];
        for (let from = 0; from < cap; from += page) {
            const { data, error } = await supabase.from('leads').select('id,status,source,created_at,contact_name,company')
                .eq('organization_id', organizationId).order('created_at', { ascending: false }).range(from, from + page - 1);
            if (error) throw new Error('Não foi possível carregar a jornada.');
            leads.push(...((data || []) as typeof leads));
            if (!data || data.length < page) break;
        }
        const events: Array<{ lead_id: string; created_at: string }> = [];
        for (let from = 0; from < cap; from += page) {
            const { data, error } = await supabase.from('lead_events').select('lead_id,created_at')
                .eq('organization_id', organizationId).eq('kind', 'stage').order('created_at', { ascending: false }).range(from, from + page - 1);
            if (error) throw new Error('Não foi possível carregar a jornada.');
            events.push(...((data || []) as typeof events));
            if (!data || data.length < page) break;
        }
        return { leads, events };
    }

    /**
     * Rows for the journey indicators: leads that arrived since the cutoff,
     * their history and member names. Paged, because the API returns at most
     * 1,000 rows per request.
     */
    static async getJourneyReportData(organizationId: string, cutoff: string | null) {
        const supabase = createAdminClient();
        const page = 1000, cap = 20_000;
        const leads: Array<{ id: string; status: string; source: string | null; origin: string | null; utm_source: string | null; utm_medium: string | null; owner_id: string | null; lost_reason: string | null; created_at: string }> = [];
        for (let from = 0; from < cap; from += page) {
            let query = supabase.from('leads').select('id,status,source,origin,utm_source,utm_medium,owner_id,lost_reason,created_at')
                .eq('organization_id', organizationId);
            if (cutoff) query = query.gte('created_at', cutoff);
            const { data, error } = await query.order('created_at', { ascending: true }).range(from, from + page - 1);
            if (error) throw new Error('Não foi possível carregar os indicadores.');
            leads.push(...((data || []) as typeof leads));
            if (!data || data.length < page) break;
        }
        const events: Array<{ lead_id: string; kind: string; from_status: string | null; to_status: string | null; created_at: string }> = [];
        for (let from = 0; from < cap * 5; from += page) {
            let query = supabase.from('lead_events').select('lead_id,kind,from_status,to_status,created_at')
                .eq('organization_id', organizationId).in('kind', ['created', 'stage']);
            if (cutoff) query = query.gte('created_at', cutoff);
            const { data, error } = await query.order('created_at', { ascending: true }).range(from, from + page - 1);
            if (error) throw new Error('Não foi possível carregar os indicadores.');
            events.push(...((data || []) as typeof events));
            if (!data || data.length < page) break;
        }
        const members = await LeadService.getMembers(organizationId);
        return { leads, events, members };
    }

    /**
     * Everything the CRM keeps about one lead, for a data-subject request
     * (LGPD): the lead record, its history, tasks and conversations. Tenant
     * columns are left out; nothing from other leads or organizations.
     */
    static async exportLeadData(organizationId: string, leadId: string): Promise<LeadDataExport> {
        const supabase = createAdminClient();
        const { data: lead, error } = await supabase
            .from('leads').select('*').eq('id', leadId).eq('organization_id', organizationId).maybeSingle();
        if (error || !lead) throw new Error('Lead não encontrado.');
        const { organization_id: _tenant, ...record } = lead as Record<string, unknown>;

        const [events, tasks, appointments, conversations, deals, proposals, waitlist, weeklyTimes] = await Promise.all([
            supabase.from('lead_events').select('kind,from_status,to_status,lost_reason,actor_type,created_at')
                .eq('organization_id', organizationId).eq('lead_id', leadId).order('created_at', { ascending: true }).limit(5000),
            supabase.from('activities').select('title,status,"dueDate",created_at')
                .eq('organization_id', organizationId).eq('lead_id', leadId).order('created_at', { ascending: true }).limit(5000),
            supabase.from('appointments').select('service_name,professional_name,starts_at,ends_at,status,provider,modality,unit,created_at,cancelled_at')
                .eq('organization_id', organizationId).eq('lead_id', leadId).order('starts_at', { ascending: true }).limit(5000),
            supabase.from('omnichannel_conversations').select('id,channel,contact_name,contact_phone,status,created_at,closed_at')
                .eq('organization_id', organizationId).eq('lead_id', leadId).order('created_at', { ascending: true }).limit(500),
            supabase.from('deals').select('id', { count: 'exact', head: true }).eq('organization_id', organizationId).eq('lead_id', leadId),
            supabase.from('proposals').select('id', { count: 'exact', head: true }).eq('organization_id', organizationId).eq('lead_id', leadId),
            supabase.from('waitlist_entries').select('service_name,professional_name,preference,status,created_at,resolved_at')
                .eq('organization_id', organizationId).eq('lead_id', leadId).order('created_at', { ascending: true }).limit(500),
            supabase.from('appointment_series').select('service_name,professional_name,weekday,start_time,duration_minutes,modality,unit,starts_on,ends_on,created_at')
                .eq('organization_id', organizationId).eq('lead_id', leadId).order('created_at', { ascending: true }).limit(500),
        ]);
        if (events.error || tasks.error || appointments.error || conversations.error || waitlist.error || weeklyTimes.error) throw new Error('Não foi possível reunir os dados do lead.');

        const conversationRows = (conversations.data || []) as Array<Record<string, unknown> & { id: string }>;
        const messages: Array<Record<string, unknown> & { conversation_id: string }> = [];
        if (conversationRows.length) {
            const page = 1000;
            for (let from = 0; from < 50_000; from += page) {
                const { data, error: messageError } = await supabase.from('omnichannel_messages')
                    .select('conversation_id,sender_type,content,created_at')
                    .eq('organization_id', organizationId).in('conversation_id', conversationRows.map((row) => row.id))
                    .order('created_at', { ascending: true }).range(from, from + page - 1);
                if (messageError) throw new Error('Não foi possível reunir as mensagens do lead.');
                messages.push(...((data || []) as typeof messages));
                if (!data || data.length < page) break;
            }
        }

        let teamMessages: unknown[] = [];
        if (conversationRows.length) {
            const { data, error: teamError } = await supabase.from('team_messages').select('content,created_at')
                .eq('organization_id', organizationId).in('conversation_id', conversationRows.map((row) => row.id))
                .order('created_at', { ascending: true }).limit(5000);
            if (teamError) throw new Error('Não foi possível reunir as mensagens da equipe sobre o lead.');
            teamMessages = data || [];
        }

        return {
            exportedAt: new Date().toISOString(),
            lead: record,
            history: events.data || [],
            tasks: tasks.data || [],
            appointments: appointments.data || [],
            weeklyTimes: weeklyTimes.data || [],
            waitlist: waitlist.data || [],
            teamMessages,
            conversations: conversationRows.map(({ id, ...conversation }) => ({
                ...conversation,
                messages: messages.filter((message) => message.conversation_id === id)
                    .map(({ conversation_id: _conversation, ...message }) => message),
            })),
            linked: { deals: deals.count || 0, proposals: proposals.count || 0 },
        };
    }

    /**
     * Erases a lead on a data-subject request (LGPD): its conversations and
     * messages (and team chat messages about them), its tasks, the CRM's record of its appointments (the official
     * agenda keeps its own) and the lead itself (history goes with it). Deals and
     * proposals created from the lead are company records and stay, unlinked.
     */
    static async eraseLeadData(organizationId: string, leadId: string) {
        await LeadService.assertLeadInOrganization(organizationId, leadId);
        const supabase = createAdminClient();
        const { data: owned } = await supabase.from('omnichannel_conversations').select('id')
            .eq('organization_id', organizationId).eq('lead_id', leadId);
        const ownedIds = ((owned || []) as { id: string }[]).map((row) => row.id);
        if (ownedIds.length) {
            const team = await supabase.from('team_messages').delete()
                .eq('organization_id', organizationId).in('conversation_id', ownedIds);
            if (team.error) throw new Error('Não foi possível excluir as mensagens da equipe sobre o lead.');
        }
        const conversations = await supabase.from('omnichannel_conversations').delete()
            .eq('organization_id', organizationId).eq('lead_id', leadId);
        if (conversations.error) throw new Error('Não foi possível excluir as conversas do lead.');
        const tasks = await supabase.from('activities').delete()
            .eq('organization_id', organizationId).eq('lead_id', leadId);
        if (tasks.error) throw new Error('Não foi possível excluir as tarefas do lead.');
        const appointments = await supabase.from('appointments').delete()
            .eq('organization_id', organizationId).eq('lead_id', leadId);
        if (appointments.error) throw new Error('Não foi possível excluir os agendamentos do lead.');
        const weekly = await supabase.from('appointment_series').delete()
            .eq('organization_id', organizationId).eq('lead_id', leadId);
        if (weekly.error) throw new Error('Não foi possível excluir os horários fixos do lead.');
        const waitlist = await supabase.from('waitlist_entries').delete()
            .eq('organization_id', organizationId).eq('lead_id', leadId);
        if (waitlist.error) throw new Error('Não foi possível tirar o lead da lista de espera.');
        const lead = await supabase.from('leads').delete()
            .eq('organization_id', organizationId).eq('id', leadId);
        if (lead.error) throw new Error('Não foi possível excluir o lead.');
        return true;
    }

    static async deleteLead(userId: string, id: string, organizationId: string) {
        const supabase = createAdminClient();
        const { error } = await supabase
            .from('leads')
            .delete()
            .eq('id', id)
            .eq('organization_id', organizationId);
        if (error) throw new Error('Não foi possível excluir o lead.');
        return true;
    }

    // ── Lead tasks (activities with lead_id) ────────────────────────────────

    /** Throws unless the lead belongs to the organization. */
    private static async assertLeadInOrganization(organizationId: string, leadId: string) {
        const supabase = createAdminClient();
        const { data, error } = await supabase
            .from('leads').select('id').eq('id', leadId).eq('organization_id', organizationId).maybeSingle();
        if (error || !data) throw new Error('Lead não encontrado.');
    }

    static async getLeadTasks(organizationId: string, leadId: string): Promise<LeadTask[]> {
        await LeadService.assertLeadInOrganization(organizationId, leadId);
        const supabase = createAdminClient();
        const { data, error } = await supabase
            .from('activities')
            .select('id,title,status,"dueDate",created_at')
            .eq('organization_id', organizationId)
            .eq('lead_id', leadId)
            .order('created_at', { ascending: false })
            .limit(100);
        if (error) throw new Error('Não foi possível carregar as tarefas do lead.');
        return (data || []).map((row: { id: string; title: string; status: LeadTask['status']; dueDate: string | null; created_at: string }) => ({
            id: row.id, title: row.title, status: row.status, dueDate: row.dueDate, createdAt: row.created_at,
        }));
    }

    static async createLeadTask(userId: string, organizationId: string, leadId: string, title: string, dueDate: string | null) {
        await LeadService.assertLeadInOrganization(organizationId, leadId);
        const supabase = createAdminClient();
        const now = new Date().toISOString();
        const { error } = await supabase.from('activities').insert([{
            title, type: 'task', status: 'pending', priority: 'medium',
            "dueDate": dueDate, "assignedTo": userId, lead_id: leadId,
            organization_id: organizationId, source: 'manual', created_at: now, updated_at: now,
        }]);
        if (error) throw new Error('Não foi possível criar a tarefa.');
        return true;
    }

    static async setLeadTaskDone(organizationId: string, leadId: string, taskId: string, done: boolean) {
        await LeadService.assertLeadInOrganization(organizationId, leadId);
        const supabase = createAdminClient();
        const { error } = await supabase.from('activities')
            .update({ status: done ? 'completed' : 'pending', updated_at: new Date().toISOString() })
            .eq('id', taskId).eq('lead_id', leadId).eq('organization_id', organizationId);
        if (error) throw new Error('Não foi possível atualizar a tarefa.');
        return true;
    }

    static async convertLeadToDeal(userId: string, organizationId: string, leadId: string, conversionData: Partial<Lead>) {
        const supabase = createAdminClient();

        const before = await LeadService.current(organizationId, leadId);
        const allowed: Partial<Lead> = {};
        for (const field of CONVERSION_FIELDS) {
            if (Object.prototype.hasOwnProperty.call(conversionData, field)) (allowed as Record<string, unknown>)[field] = conversionData[field];
        }

        // 1. Update Lead Status
        const { error: leadError } = await supabase
            .from('leads')
            .update({ ...allowed, status: 'Convertido' })
            .eq('id', leadId)
            .eq('organization_id', organizationId);

        if (leadError) throw new Error('Não foi possível converter o lead.');

        // 2. Create Account
        const accountData = {
            organization_id: organizationId,
            name: normalizeCasing(conversionData.company, 'name'),
            cnpj: normalizeTaxId(conversionData.cnpj),
            ie: conversionData.ie,
            zip: normalizeZip(conversionData.zip),
            street: normalizeCasing(conversionData.street, 'address'),
            number: conversionData.number,
            complement: conversionData.complement,
            neighborhood: normalizeCasing(conversionData.neighborhood, 'address'),
            city: normalizeCasing(conversionData.city, 'address'),
            state: normalizeCasing(conversionData.state, 'address'),
            industry: normalizeCasing(conversionData.interest, 'name') || 'Novos Negócios',
            status: 'Ativo'
        };

        const { data: newAccount, error: accError } = await supabase
            .from('accounts')
            .insert([accountData])
            .select()
            .single();

        if (accError) throw new Error('Não foi possível converter o lead.');

        // 3. Create Contact for Account
        const contactData = {
            organization_id: organizationId,
            account_id: newAccount.id,
            name: normalizeCasing(conversionData.contact_name, 'name'),
            email: conversionData.email,
            mobile_phone: normalizePhone(conversionData.phone),
            role: 'Contato Comercial',
            is_primary: true
        };

        const { error: contactError } = await supabase.from('account_contacts').insert([contactData]);
        if (contactError) console.error('[LeadService] contact creation failed');

        // 4. Create Deal
        const dealData = {
            organization_id: organizationId,
            title: `Oportunidade: ${conversionData.interest || 'Novos Produtos'}`,
            account_id: newAccount.id,
            status: 'qualification',
            value: 10000,
            probability: 30,
            close_date: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
            owner_id: userId
        };

        const { error: dealError } = await supabase.from('deals').insert([dealData]);
        if (dealError) throw new Error('Não foi possível converter o lead.');

        if (before.status !== 'Convertido') {
            await LeadService.recordEvent(organizationId, leadId, { kind: 'stage', fromStatus: before.status, toStatus: 'Convertido', actorId: userId });
        }
        await LeadService.recordEvent(organizationId, leadId, { kind: 'converted', actorId: userId });
        return { success: true };
    }
}
