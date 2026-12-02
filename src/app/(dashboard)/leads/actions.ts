'use server';

import { Lead, LeadTask } from '@/types/lead';
import { leadInterestOptions, type LeadEvent, type LeadMember } from '../../../config/lead-journey';
import { computeCareByChannel, computeLeadJourneyReport, isLeadReportPeriod, leadReportCutoff, type LeadJourneyReport, type LeadReportPeriod } from '../../../config/lead-journey-report';
import { revalidatePath } from 'next/cache';
import { requireSessionContext } from '@/lib/auth-server';
import { requirePermission } from '@/lib/server-authorization';
import { requireAuditedAdminAction } from '@/lib/admin-audit';
import { SettingsService } from '@/services/SettingsService';
import { isLeadStageKey, leadStageLabel, leadCompanyFor, lossReasonFor, missingLeadFields, resolveLeadFunnel, type LeadFunnel } from '../../../config/lead-funnel';

import { LeadService, type LeadDataExport } from '@/services/LeadService';
import { SchedulingService } from '@/services/SchedulingService';
import { WhatsAppService } from '@/services/WhatsAppService';
import { LOAD_DAYS, cancelReasonCounts, professionalLoad } from '../../../config/agenda-insights';
import { LEAD_TIMELINE_LIMITS, buildLeadTimeline, type LeadTimelineEntry } from '../../../config/lead-timeline';
import { lastStageMoves, nextAppointments, type UpcomingAppointment } from '../../../config/journey-board';

export interface JourneyBoardContext {
    userId: string;
    serverNow: string;
    timeZone: string;
    /** Latest stage change per lead id. */
    lastMoves: Record<string, string>;
    /** Next confirmed appointment per lead id (next 60 days). */
    appointments: Record<string, UpcomingAppointment>;
}

/**
 * What the journey board adds to the lead list: when each person last moved
 * and their next appointment. Each part fails on its own and comes back empty.
 */
export async function getJourneyBoardContext(): Promise<JourneyBoardContext> {
    const { userId, organizationId } = await requireSessionContext();
    const now = Date.now();
    const scheduling = await SchedulingService.settings(organizationId).catch(() => null);
    const [events, appointments] = await Promise.all([
        LeadService.getStageMoves(organizationId).catch(() => []),
        scheduling && scheduling.provider !== 'none'
            ? SchedulingService.between(organizationId, new Date(now).toISOString(), new Date(now + 60 * 86_400_000).toISOString()).catch(() => [])
            : Promise.resolve([]),
    ]);
    return {
        userId,
        serverNow: new Date(now).toISOString(),
        timeZone: scheduling?.timeZone || 'America/Sao_Paulo',
        lastMoves: lastStageMoves(events),
        appointments: nextAppointments(appointments, now),
    };
}

/**
 * Choices of the lead's "Interesse": the services of the agenda and of the
 * assistant (Configurações → Agenda and Assistente), without repeats. Empty
 * when none is set up; the form then offers the organization's product lines.
 */
export async function getLeadInterestOptions(): Promise<string[]> {
    const { organizationId } = await requireSessionContext();
    const [scheduling, agent] = await Promise.all([
        SchedulingService.settings(organizationId).catch(() => null),
        SettingsService.getServiceAgentSettings(organizationId).catch(() => null),
    ]);
    return leadInterestOptions(scheduling?.services ?? [], agent?.services ?? []);
}

export async function getLeads() {
    const { userId, organizationId } = await requireSessionContext();
    return await LeadService.getLeads(userId, organizationId);
}

/** Required fields depend on the organization's contact model. */
async function applyContactModel(organizationId: string, lead: Partial<Lead>, partial: boolean): Promise<Partial<Lead>> {
    const funnel = resolveLeadFunnel(await SettingsService.getLeadFunnelSettings(organizationId));
    const missing = missingLeadFields(funnel.contactModel, lead, partial);
    if (missing.length > 0) throw new Error('Preencha: ' + missing.join(', ') + '.');
    if (partial && !Object.prototype.hasOwnProperty.call(lead, 'company')) return lead;
    return { ...lead, company: leadCompanyFor(funnel.contactModel, lead) ?? lead.company };
}

/**
 * Other leads of the organization with this phone, for the warning in the
 * lead form. It warns and never blocks: a parent may book for a child with
 * the same number.
 */
export async function findLeadsWithPhone(phone: string, excludeId?: string | null): Promise<Array<{ id: string; name: string; status: string | null }>> {
    const { organizationId } = await requireSessionContext();
    if (typeof phone !== 'string' || phone.length > 40) return [];
    const matches = await LeadService.findByPhone(organizationId, phone, isId(excludeId) ? excludeId : null);
    return matches.slice(0, 5).map((row) => ({ id: row.id, name: row.contact_name || row.company || 'Sem nome', status: row.status ?? null }));
}

/** Conversation of the lead in the service inbox, for "Ver conversa" in the lead sheet. */
export async function getLeadConversationId(leadId: string): Promise<string | null> {
    if (!isId(leadId)) return null;
    const { organizationId } = await requirePermission('leads:edit');
    return LeadService.latestConversationId(organizationId, leadId);
}

/** First WhatsApp message to a lead who never wrote, through the approved template. */
export async function startLeadConversation(leadId: string): Promise<{ success: true; conversationId: string } | { success: false; error: string; conversationId?: string }> {
    if (!isId(leadId)) return { success: false, error: 'Lead inválido.' };
    const { organizationId, userId } = await requirePermission('leads:edit');
    const result = await WhatsAppService.startConversation(organizationId, leadId, userId);
    if (!result.ok) return { success: false, error: result.message, conversationId: result.conversationId };
    revalidatePath('/atendimento');
    revalidatePath('/leads');
    return { success: true, conversationId: result.conversationId };
}

export async function createLead(lead: Partial<Lead>) {
    const { userId, organizationId } = await requireSessionContext();
    const data = await LeadService.createLead(userId, organizationId, await applyContactModel(organizationId, lead, false));
    revalidatePath('/leads');
    return data;
}

export async function updateLead(id: string, updates: Partial<Lead>) {
    const { userId, organizationId } = await requireSessionContext();
    await LeadService.updateLead(userId, id, organizationId, await applyContactModel(organizationId, updates, true));
    revalidatePath('/leads');
}

export async function deleteLead(id: string) {
    const { userId, organizationId } = await requirePermission('leads:delete');
    await LeadService.deleteLead(userId, id, organizationId);
    revalidatePath('/leads');
}

/** LGPD request: everything the CRM keeps about one lead. Audited; admins and managers only. */
export async function exportLeadData(id: string): Promise<LeadDataExport> {
    if (!isId(id)) throw new Error('Lead inválido.');
    const { organizationId } = await requireAuditedAdminAction('leads.data_export');
    return LeadService.exportLeadData(organizationId, id);
}

/** LGPD request: erase the lead, its conversations, tasks and history. Audited; admins and managers only. */
export async function eraseLeadData(id: string) {
    if (!isId(id)) throw new Error('Lead inválido.');
    const { organizationId } = await requireAuditedAdminAction('leads.data_erase');
    await LeadService.eraseLeadData(organizationId, id);
    revalidatePath('/leads');
    revalidatePath('/atendimento');
}

/** The organization's lead funnel (Kanban columns). */
export async function getLeadFunnel(): Promise<LeadFunnel> {
    const { organizationId } = await requireSessionContext();
    return resolveLeadFunnel(await SettingsService.getLeadFunnelSettings(organizationId));
}

/**
 * Move a lead to another Kanban column. Only the status changes, and only to
 * a column of the caller's organization funnel.
 */
export async function updateLeadStage(id: string, status: string, lostReason?: string | null) {
    const { userId, organizationId } = await requirePermission('leads:edit');
    const funnel = resolveLeadFunnel(await SettingsService.getLeadFunnelSettings(organizationId));
    if (typeof id !== 'string' || !id || !isLeadStageKey(funnel, status)) {
        return { success: false, error: 'Etapa inválida para este funil.' };
    }
    // The reason is kept only on a lost column and only from the funnel's list.
    await LeadService.updateLead(userId, id, organizationId, { status, lost_reason: lossReasonFor(funnel, status, lostReason) });
    revalidatePath('/leads');
    return { success: true };
}

// ── Lead drawer: tasks and notes ───────────────────────────────────────────

export async function getLeadTasks(leadId: string): Promise<LeadTask[]> {
    const { organizationId } = await requireSessionContext();
    if (typeof leadId !== 'string' || !leadId) return [];
    return await LeadService.getLeadTasks(organizationId, leadId);
}

const cleanTaskTitle = (value: unknown) =>
    typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 200) : '';

export async function createLeadTask(leadId: string, title: string, dueDate?: string | null) {
    const { userId, organizationId } = await requirePermission('leads:edit');
    const cleanTitle = cleanTaskTitle(title);
    if (!leadId || !cleanTitle) return { success: false, error: 'Escreva a tarefa.' };
    const due = typeof dueDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(dueDate) ? dueDate : null;
    await LeadService.createLeadTask(userId, organizationId, leadId, cleanTitle, due);
    return { success: true };
}

export async function setLeadTaskDone(leadId: string, taskId: string, done: boolean) {
    const { organizationId } = await requirePermission('leads:edit');
    await LeadService.setLeadTaskDone(organizationId, leadId, taskId, done === true);
    return { success: true };
}

export async function saveLeadNotes(leadId: string, notes: string) {
    const { userId, organizationId } = await requirePermission('leads:edit');
    const clean = typeof notes === 'string' ? notes.slice(0, 5000) : '';
    await LeadService.updateLead(userId, leadId, organizationId, { notes: clean });
    revalidatePath('/leads');
    return { success: true };
}

// ── Lead drawer: journey history and owner ─────────────────────────────────

const isId = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f-]{36}$/i.test(value);

export async function getLeadEvents(leadId: string): Promise<LeadEvent[]> {
    const { organizationId } = await requireSessionContext();
    if (!isId(leadId)) return [];
    return await LeadService.getLeadEvents(organizationId, leadId);
}

/**
 * The lead's single timeline: journey events, appointments and the latest
 * messages. Each part fails on its own; `partial` says something is missing.
 */
export async function getLeadTimeline(leadId: string): Promise<{ entries: LeadTimelineEntry[]; partial: boolean }> {
    const { organizationId } = await requirePermission('leads:edit');
    if (!isId(leadId)) return { entries: [], partial: false };
    const [funnelSettings, events, appointments, messages, scheduling] = await Promise.all([
        SettingsService.getLeadFunnelSettings(organizationId),
        LeadService.getLeadEvents(organizationId, leadId).catch(() => null),
        SchedulingService.historyForLead(organizationId, leadId).catch(() => null),
        LeadService.timelineMessages(organizationId, leadId, LEAD_TIMELINE_LIMITS.messages).catch(() => null),
        SchedulingService.settings(organizationId).catch(() => null),
    ]);
    const funnel = resolveLeadFunnel(funnelSettings);
    return {
        entries: buildLeadTimeline({
            events: events ?? [], appointments: appointments ?? [], messages: messages ?? [],
            stageLabel: (status) => (status ? leadStageLabel(funnel, status) : '—'),
            timeZone: scheduling?.timeZone || 'America/Sao_Paulo',
        }),
        partial: !events || !appointments || !messages,
    };
}

/** Active members of the organization who can own leads. */
export async function getLeadMembers(): Promise<LeadMember[]> {
    const { organizationId } = await requireSessionContext();
    return await LeadService.getMembers(organizationId);
}

export async function setLeadOwner(leadId: string, ownerId: string | null) {
    const { userId, organizationId } = await requirePermission('leads:edit');
    if (!isId(leadId) || (ownerId !== null && !isId(ownerId))) return { success: false, error: 'Responsável inválido.' };
    try {
        await LeadService.updateLead(userId, leadId, organizationId, { owner_id: ownerId });
    } catch {
        return { success: false, error: 'Não foi possível trocar o responsável.' };
    }
    revalidatePath('/leads');
    return { success: true };
}

// ── Journey indicators ──────────────────────────────────────────────────────

/** Indicators of the leads that arrived in the period (same visibility as the board). */
export async function getLeadJourneyReport(period: LeadReportPeriod = '90'): Promise<LeadJourneyReport> {
    const { organizationId } = await requireSessionContext();
    const safePeriod: LeadReportPeriod = isLeadReportPeriod(period) ? period : '90';
    const funnel = resolveLeadFunnel(await SettingsService.getLeadFunnelSettings(organizationId));
    const { leads, events, members } = await LeadService.getJourneyReportData(organizationId, leadReportCutoff(safePeriod));
    const ids = new Set(leads.map((lead) => lead.id));
    const report = computeLeadJourneyReport(
        funnel, safePeriod,
        leads.map((lead) => ({ ...lead, source: lead.source || lead.origin })),
        events.filter((event) => ids.has(event.lead_id)),
        new Map(members.map((member) => [member.id, member.name])),
    );
    // Care funnel by channel, only where an agenda exists to mark visits.
    const scheduling = await SchedulingService.settings(organizationId).catch(() => null);
    if (scheduling && scheduling.provider !== 'none') {
        const visits = await SchedulingService.attendanceOf(organizationId, [...ids]).catch(() => null);
        report.care = visits ? computeCareByChannel(funnel, leads, visits) : null;
        // Appointments of the period (not only of the period's leads) and the next 7 days.
        const now = Date.now();
        const cutoff = leadReportCutoff(safePeriod, now);
        const [period, upcoming] = await Promise.all([
            SchedulingService.reportRows(organizationId, cutoff, now).catch(() => null),
            SchedulingService.between(organizationId, new Date(now).toISOString(), new Date(now + LOAD_DAYS * 86_400_000).toISOString()).catch(() => null),
        ]);
        report.agenda = period && upcoming
            ? { cancelReasons: cancelReasonCounts(period, cutoff), professionals: professionalLoad(scheduling, upcoming, period, now) }
            : null;
    }
    return report;
}

export interface PersonSearchResult {
    id: string;
    name: string;
    phone: string | null;
    status: string;
}

/**
 * People in the journey whose name or phone matches, for the header search of
 * the care layout. Characters that would change the filter are dropped.
 */
export async function searchPeople(query: string): Promise<PersonSearchResult[]> {
    const { organizationId } = await requireSessionContext();
    const term = String(query || '').replace(/[,()%*\\]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 80);
    if (term.length < 2) return [];
    const digits = term.replace(/\D/g, '');
    return LeadService.searchPeople(organizationId, term, digits.length >= 4 ? digits : null);
}
