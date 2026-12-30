'use server';

import { Lead, LeadTask } from '@/types/lead';
import type { AppointmentView } from '../../../config/scheduling';
import { leadInterestOptions, type LeadEvent, type LeadMember } from '../../../config/lead-journey';
import { computeCareByChannel, computeLeadJourneyReport, isLeadReportPeriod, leadReportCutoff, type LeadJourneyReport, type LeadReportPeriod } from '../../../config/lead-journey-report';
import { revalidatePath } from 'next/cache';
import { requireSessionContext } from '@/lib/auth-server';
import { requirePermission } from '@/lib/server-authorization';
import { requireAuditedAdminAction } from '@/lib/admin-audit';
import { isValidCpf } from '@/lib/cpf';
import { SettingsService } from '@/services/SettingsService';
import { isLeadStageKey, leadStageLabel, leadCompanyFor, lossReasonFor, missingLeadFields, resolveLeadFunnel, type LeadFunnel } from '../../../config/lead-funnel';

import { LeadService, type LeadDataExportWithPaymentPreference } from '@/services/LeadService';
import { PaymentService } from '@/services/PaymentService';
import { AppointmentPriceService } from '@/services/AppointmentPriceService';
import { PatientHealthPlanService } from '@/services/PatientHealthPlanService';
import { PatientReferralService } from '@/services/PatientReferralService';
import { PatientMinorService } from '@/services/PatientMinorService';
import { PixReceiptService } from '@/services/PixReceiptService';
import { PatientSurveyService } from '@/services/PatientSurveyService';
import { PatientRecordService } from '@/services/PatientRecordService';
import { SessionNoteService } from '@/services/SessionNoteService';
import { FinancialGuardianService } from '@/services/FinancialGuardianService';
import { SchedulingService } from '@/services/SchedulingService';
import { AgendaBlockService } from '@/services/AgendaBlockService';
import { WhatsAppService } from '@/services/WhatsAppService';
import { LOAD_DAYS, cancelReasonCounts, professionalLoad } from '../../../config/agenda-insights';
import { ONLINE_SWITCH_RULES, currentOnlineStreak, onlineStreakLine } from '../../../config/online-switch';
import { sessionNoteAccessCovers } from '../../../config/session-notes';
import {
    ATTENDANCE_HISTORY_DAYS, ATTENDANCE_RULES, attendancePeriodDays, computeAttendanceReport, frequencyLine, frequencyOf, isAtRisk, isAttendanceReportPeriod,
    type AttendanceReport, type AttendanceReportPeriod, type Frequency,
} from '../../../config/attendance-insights';
import { LEAD_TIMELINE_LIMITS, buildLeadTimeline, type LeadTimelineEntry } from '../../../config/lead-timeline';
import { lastStageMoves, nextAppointments, type UpcomingAppointment } from '../../../config/journey-board';
import { LEAD_BULK_LIMIT, addLeadTag, cleanLeadTag, isLeadTemperature, sanitizeLeadTags, type LeadBulkChange } from '../../../config/lead-tags';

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

/** Payment, address and notes stay with the roles that see finance (administrator, manager). */
const FINANCE_ONLY_FIELDS = ['payment_method', 'notes', 'description', 'value', 'cnpj', 'ie', 'position', 'street', 'number', 'complement',
    'neighborhood', 'city', 'state', 'zip'] as const;

export async function getLeads() {
    const { userId, organizationId } = await requireSessionContext();
    const leads = await LeadService.getLeads(userId, organizationId);
    const canSeeFinance = await requirePermission('billing:view').then(() => true, () => false);
    if (canSeeFinance) return leads;
    // Reception and Consulta need the name, phone and agenda, not the payment data or the history.
    return leads.map((lead) => {
        const reduced: Record<string, unknown> = { ...lead };
        for (const field of FINANCE_ONLY_FIELDS) delete reduced[field];
        return reduced as unknown as typeof lead;
    });
}

/** Required fields depend on the organization's contact model. */
async function applyContactModel(organizationId: string, lead: Partial<Lead>, partial: boolean): Promise<Partial<Lead>> {
    const funnel = resolveLeadFunnel(await SettingsService.getLeadFunnelSettings(organizationId));
    const missing = missingLeadFields(funnel.contactModel, lead, partial);
    if (missing.length > 0) throw new Error('Preencha: ' + missing.join(', ') + '.');
    if (funnel.contactModel === 'person' && lead.cnpj && !isValidCpf(lead.cnpj)) throw new Error('Preencha um CPF válido ou deixe o campo em branco.');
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
    const { userId, organizationId } = await requirePermission('leads:create');
    const data = await LeadService.createLead(userId, organizationId, await applyContactModel(organizationId, lead, false));
    revalidatePath('/leads');
    return data;
}

export async function updateLead(id: string, updates: Partial<Lead>) {
    const { userId, organizationId } = await requirePermission('leads:edit');
    await LeadService.updateLead(userId, id, organizationId, await applyContactModel(organizationId, updates, true));
    revalidatePath('/leads');
}

export async function deleteLead(id: string) {
    const { userId, organizationId } = await requirePermission('leads:delete');
    await LeadService.deleteLead(userId, id, organizationId);
    revalidatePath('/leads');
}

/** LGPD request: everything the CRM keeps about one lead. Audited; admins and managers only. */
export async function exportLeadData(id: string): Promise<LeadDataExportWithPaymentPreference> {
    if (!isId(id)) throw new Error('Lead inválido.');
    const { organizationId } = await requireAuditedAdminAction('leads.data_export');
    const [data, sessionNotes, surveys, monthlyDueDayPreference, appointmentPriceHistory, financial, financialGuardian, healthPlan, referrals, minorRecord] = await Promise.all([
        LeadService.exportLeadData(organizationId, id),
        SessionNoteService.exportForLead(organizationId, id),
        PatientSurveyService.forLead(organizationId, id).catch(() => null),
        PaymentService.leadMonthlyDueDay(organizationId, id),
        AppointmentPriceService.exportForLead(organizationId, id),
        PatientRecordService.exportFinancial(organizationId, id),
        FinancialGuardianService.get(organizationId, id),
        PatientHealthPlanService.exportForLead(organizationId, id),
        PatientReferralService.exportForLead(organizationId, id),
        PatientMinorService.exportForLead(organizationId, id),
    ]);
    return {
        ...data,
        monthlyDueDayPreference,
        appointmentPriceHistory,
        financial,
        financialGuardian,
        healthPlan,
        referrals,
        minorRecord,
        ...(sessionNotes ? { sessionNotes } : {}),
        ...(surveys && (surveys.surveys.length || surveys.optedOut) ? { satisfactionSurveys: surveys } : {}),
    };
}

/** LGPD request: erase the lead, its conversations, tasks and history. Audited; admins and managers only. */
export async function eraseLeadData(id: string) {
    if (!isId(id)) throw new Error('Lead inválido.');
    const { organizationId, userId } = await requireAuditedAdminAction('leads.data_erase');
    // One transaction that can be repeated. The anotações de atendimento (and their audio) are kept on
    // purpose: they are the professional's clinical record, tied to the anonymized patient row.
    // The referral files (CID, medical data) are erased with the patient; the rows go with the patient row.
    // A minor's authorization stays only when the patient was attended: it belongs to that clinical record.
    await PixReceiptService.removeUnchargedForLead(organizationId, id);
    await PatientMinorService.eraseForLead(organizationId, id);
    await PatientReferralService.removeFilesForLead(organizationId, id);
    await LeadService.eraseLeadData(organizationId, id, userId);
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
    const { organizationId } = await requirePermission('billing:view');
    if (!isId(leadId)) return [];
    return await LeadService.getLeadEvents(organizationId, leadId);
}

/**
 * The lead's single timeline: journey events, appointments and the latest
 * messages. Each part fails on its own; `partial` says something is missing.
 */
export async function getLeadTimeline(leadId: string): Promise<{ entries: LeadTimelineEntry[]; partial: boolean }> {
    await requirePermission('billing:view');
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

// ── Temperature, tags and bulk changes (journey list) ─────────────────────

const QUALIFIERS_MISSING = 'Temperatura e etiquetas ainda não estão ativas no banco. Aplique a atualização do banco e tente de novo.';

/** Missing column (database not updated yet) or another failure. */
function qualifierError(error: unknown, fallback: string): string {
    const text = error instanceof Error ? error.message : '';
    return /temperature|tags|column/i.test(text) ? QUALIFIERS_MISSING : fallback;
}

const updateQualifiers = (_userId: string, organizationId: string, leadId: string, patch: Partial<Pick<Lead, 'temperature' | 'tags'>>) =>
    LeadService.updateQualifiers(organizationId, leadId, patch);

export async function setLeadTemperature(leadId: string, temperature: string | null) {
    const { userId, organizationId } = await requirePermission('leads:edit');
    if (!isId(leadId) || (temperature !== null && !isLeadTemperature(temperature))) return { success: false, error: 'Temperatura inválida.' };
    try {
        await updateQualifiers(userId, organizationId, leadId, { temperature });
    } catch (error) {
        return { success: false, error: qualifierError(error, 'Não foi possível salvar a temperatura.') };
    }
    revalidatePath('/leads');
    return { success: true };
}

export async function setLeadTags(leadId: string, tags: unknown) {
    const { userId, organizationId } = await requirePermission('leads:edit');
    if (!isId(leadId)) return { success: false, error: 'Pessoa inválida.' };
    const clean = sanitizeLeadTags(tags);
    try {
        await updateQualifiers(userId, organizationId, leadId, { tags: clean });
    } catch (error) {
        return { success: false, error: qualifierError(error, 'Não foi possível salvar as etiquetas.') };
    }
    revalidatePath('/leads');
    return { success: true, tags: clean };
}

/**
 * The same change for several people of the list. Stage moves follow the
 * funnel (never to an exit, which needs a reason per person) and are recorded
 * in the history like single moves.
 */
export async function bulkUpdateLeads(leadIds: unknown, change: LeadBulkChange): Promise<{ success: boolean; updated: number; failed: number; error?: string }> {
    const { userId, organizationId } = await requirePermission('leads:edit');
    const ids = Array.isArray(leadIds) ? Array.from(new Set(leadIds.filter(isId))).slice(0, LEAD_BULK_LIMIT) : [];
    if (!ids.length || !change || typeof change !== 'object') return { success: false, updated: 0, failed: 0, error: 'Escolha ao menos uma pessoa.' };

    let apply: (leadId: string) => Promise<void>;
    if (change.kind === 'stage') {
        const funnel = resolveLeadFunnel(await SettingsService.getLeadFunnelSettings(organizationId));
        const kind = funnel.stages.find((stage) => stage.key === change.status)?.kind;
        if (!isLeadStageKey(funnel, change.status) || kind === 'lost') return { success: false, updated: 0, failed: 0, error: 'Etapa inválida para mudança em lote.' };
        apply = async (leadId) => { await LeadService.updateLead(userId, leadId, organizationId, { status: change.status, lost_reason: null }); };
    } else if (change.kind === 'owner') {
        if (change.ownerId !== null && !isId(change.ownerId)) return { success: false, updated: 0, failed: 0, error: 'Responsável inválido.' };
        apply = async (leadId) => { await LeadService.updateLead(userId, leadId, organizationId, { owner_id: change.ownerId }); };
    } else if (change.kind === 'temperature') {
        if (change.temperature !== null && !isLeadTemperature(change.temperature)) return { success: false, updated: 0, failed: 0, error: 'Temperatura inválida.' };
        apply = (leadId) => updateQualifiers(userId, organizationId, leadId, { temperature: change.temperature });
    } else if (change.kind === 'tag') {
        const tag = cleanLeadTag(change.tag);
        if (!tag) return { success: false, updated: 0, failed: 0, error: 'Escreva a etiqueta.' };
        let current: Map<string, unknown>;
        try { current = await LeadService.tagsOf(organizationId, ids); } catch (error) {
            return { success: false, updated: 0, failed: ids.length, error: qualifierError(error, 'Não foi possível adicionar a etiqueta.') };
        }
        apply = (leadId) => updateQualifiers(userId, organizationId, leadId, { tags: addLeadTag(current.get(leadId), tag) });
    } else {
        return { success: false, updated: 0, failed: 0, error: 'Mudança inválida.' };
    }

    let updated = 0;
    let lastError: unknown = null;
    for (const leadId of ids) {
        try { await apply(leadId); updated += 1; } catch (error) { lastError = error; }
    }
    revalidatePath('/leads');
    const failed = ids.length - updated;
    return failed
        ? { success: updated > 0, updated, failed, error: qualifierError(lastError, failed === 1 ? 'Uma pessoa não foi atualizada.' : `${failed} pessoas não foram atualizadas.`) }
        : { success: true, updated, failed: 0 };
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
            // The official agenda: the Clínica Total when it is the source, as on the Agenda screen.
            SchedulingService.agendaBetween(organizationId, scheduling, new Date(now).toISOString(), new Date(now + LOAD_DAYS * 86_400_000).toISOString(), { now })
                .then((read) => read.appointments).catch(() => null),
        ]);
        // Time the professionals closed is neither booked nor free.
        const blocks = await AgendaBlockService.between(organizationId, new Date(now).toISOString(), new Date(now + LOAD_DAYS * 86_400_000).toISOString()).catch(() => []);
        // Comparing professionals (who came, who missed) and the reasons stay with administrators.
        const detailed = await isOrganizationAdmin();
        report.agenda = period && upcoming
            ? {
                cancelReasons: detailed ? cancelReasonCounts(period, cutoff) : [],
                professionals: professionalLoad(scheduling, upcoming, period, now, blocks).map((row) => detailed ? row : { ...row, attended: 0, noShow: 0, noShowRate: null }),
                detailed,
            }
            : null;
        report.attendanceReport = detailed;
    }
    report.ownerDashboard = await isOrganizationAdmin();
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

/** What "Próximo passo" on the record needs: appointments, open tasks and the agenda's time zone. */
export async function getLeadNextStepData(leadId: string): Promise<{ appointments: AppointmentView[]; tasks: LeadTask[]; timeZone: string } | null> {
    if (!isId(leadId)) return null;
    const { organizationId } = await requirePermission('leads:edit');
    const [settings, appointments, tasks] = await Promise.all([
        SchedulingService.settings(organizationId),
        SchedulingService.forLead(organizationId, leadId).catch(() => []),
        LeadService.getLeadTasks(organizationId, leadId).catch(() => []),
    ]);
    return { appointments, tasks: tasks.filter((task) => task.status === 'pending' || task.status === 'in_progress'), timeZone: settings.timeZone };
}

// ── Cancellations, misses and patients who stop coming ──────────────────────

async function isOrganizationAdmin(): Promise<boolean> {
    try { await requirePermission('settings:manage_organization'); return true; } catch { return false; }
}

export interface LeadAttendanceSummary {
    line: string;
    frequency: Frequency;
    risk: boolean;
    /** "Mudou para online": came in person, now online in a row (with the reason when recorded); null otherwise. */
    online: { line: string; reason: string | null; note: string | null } | null;
}

/** Frequency of the person in the last 12 months, for the line on the record; null without an agenda or sessions. */
export async function getLeadAttendance(leadId: string): Promise<LeadAttendanceSummary | null> {
    if (!isId(leadId)) return null;
    const { organizationId, userId } = await requirePermission('leads:edit');
    const settings = await SchedulingService.settings(organizationId);
    if (settings.provider === 'none') return null;
    const now = Date.now();
    const rows = await SchedulingService.attendanceRows(organizationId, new Date(now - ATTENDANCE_RULES.recordDays * 86_400_000).toISOString(), { leadIds: [leadId] });
    const frequency = frequencyOf(rows, now);
    if (frequency.sessions === 0 && frequency.clinicCancelled === 0) return null;
    const recent = frequencyOf(rows, now, now - ATTENDANCE_RULES.riskDays * 86_400_000);
    // Loaded apart: without the modality columns the rest of the summary still shows.
    const streak = settings.onlineSwitch.sessions === 0 ? null : await SchedulingService.modalityRows(
        organizationId, new Date(now - ONLINE_SWITCH_RULES.lookbackDays * 86_400_000).toISOString(), new Date(now + ONLINE_SWITCH_RULES.aheadDays * 86_400_000).toISOString(), { leadIds: [leadId] },
    ).then((list) => currentOnlineStreak(list, now)).catch(() => null);
    // The note may carry health information: only who may read the clinical notes of that session's professional sees it.
    const noteVisible = Boolean(streak?.note) && await SessionNoteService.access(organizationId, userId).then((access) => sessionNoteAccessCovers(access, streak?.noteProfessionalId), () => false);
    const online = streak && streak.sessions >= settings.onlineSwitch.sessions
        ? { line: onlineStreakLine(streak, settings.timeZone), reason: streak.reason, note: noteVisible ? streak.note : null }
        : null;
    return { line: frequencyLine(frequency), frequency, risk: isAtRisk(recent), online };
}

/**
 * Leads → Indicadores → Cancelamentos e faltas. Administrators only: it
 * compares professionals and shows what patients said when cancelling.
 */
export async function getAttendanceReport(period: AttendanceReportPeriod = '90'): Promise<AttendanceReport | null> {
    const { organizationId } = await requirePermission('settings:manage_organization');
    const safePeriod: AttendanceReportPeriod = isAttendanceReportPeriod(period) ? period : '90';
    const settings = await SchedulingService.settings(organizationId);
    if (settings.provider === 'none') return null;
    const now = Date.now();
    const funnel = resolveLeadFunnel(await SettingsService.getLeadFunnelSettings(organizationId));
    const closedKeys = funnel.stages.filter((stage) => stage.kind === 'closed').map((stage) => stage.key);
    const since = new Date(now - attendancePeriodDays(safePeriod) * 86_400_000).toISOString();
    const [rows, ended] = await Promise.all([
        SchedulingService.attendanceRows(organizationId, new Date(now - ATTENDANCE_HISTORY_DAYS * 86_400_000).toISOString(), { withNotes: true }),
        LeadService.endedSince(organizationId, closedKeys, since).catch(() => []),
    ]);
    const leadIds = Array.from(new Set(rows.map((row) => row.lead_id).filter((id): id is string => Boolean(id))));
    const names = await LeadService.namesOf(organizationId, leadIds).catch(() => new Map<string, string>());
    const report = computeAttendanceReport({
        period: safePeriod, rows, now, timeZone: settings.timeZone,
        leadNames: (leadId) => names.get(leadId) ?? null,
        professionalNames: new Map(settings.professionals.map((professional) => [professional.id, professional.name])),
        endReasons: ended.map((lead) => lead.reason),
    });
    return { ...report, partialSource: settings.provider !== 'crm' };
}
