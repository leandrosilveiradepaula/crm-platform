import { randomBytes } from 'node:crypto';
import { createAdminClient } from '@/lib/supabase/admin';
import { OrganizationService } from '@/services/OrganizationService';
import { AlertService } from './AlertService';
import { WhatsAppService } from './WhatsAppService';
import { LeadService } from './LeadService';
import { SchedulingService } from './SchedulingService';
import { SettingsService } from './SettingsService';
import { ServiceAgentLlmService } from './ServiceAgentLlmService';
import { leadStageKind, resolveLeadFunnel } from '@/config/lead-funnel';
import { zonedParts } from '@/config/scheduling';
import {
    PATIENT_SURVEY_SETTINGS_KEY, SURVEY_LOOKBACK_DAYS, SURVEY_SUMMARY_INSTRUCTIONS, SURVEY_TOKEN, buildSurveyReport, firstName, isLowAnswer, localMonth, monthBounds,
    previousMonth, questionText, sanitizePatientSurveySettings, sanitizeSurveyAnswers, summaryInput, surveyMessage, surveyReasonFor, surveySendingHour,
    type PatientSurveySettings, type SurveyQuestion, type SurveyReason, type SurveyReport, type SurveyReportRow, type SurveyStatus,
} from '@/config/patient-survey';

type SurveyRow = {
    id: string; organization_id: string; lead_id: string | null; appointment_id: string | null; conversation_id: string | null;
    professional_id: string | null; professional_name: string | null; unit: string | null; reason: SurveyReason; status: SurveyStatus;
    token: string; questions: unknown; nps_enabled: boolean; comment_enabled: boolean; scores: unknown; nps: number | null; comment: string | null;
    send_note: string | null; sent_at: string | null; answered_at: string | null; expires_at: string; alert_status: 'open' | 'handled' | null;
    alert_handled_at: string | null; alert_note: string | null; created_at: string;
};
const COLUMNS = 'id,organization_id,lead_id,appointment_id,conversation_id,professional_id,professional_name,unit,reason,status,token,questions,nps_enabled,comment_enabled,scores,nps,comment,send_note,sent_at,answered_at,expires_at,alert_status,alert_handled_at,alert_note,created_at';

type VisitRow = { id: string; lead_id: string | null; conversation_id: string | null; professional_id: string | null; professional_name: string; unit: string | null; starts_at: string; ends_at: string; attendance: string | null };

const questionsOf = (value: unknown): SurveyQuestion[] => (Array.isArray(value) ? value : [])
    .filter((item): item is SurveyQuestion => Boolean(item) && typeof item === 'object' && typeof (item as SurveyQuestion).id === 'string' && typeof (item as SurveyQuestion).text === 'string')
    .map((item) => ({ id: item.id, text: item.text, about: item.about === 'professional' ? 'professional' : 'clinic', team: item.team === true }));
const scoresOf = (value: unknown): Record<string, number> => {
    const out: Record<string, number> = {};
    if (value && typeof value === 'object' && !Array.isArray(value)) {
        for (const [key, score] of Object.entries(value as Record<string, unknown>)) if (Number.isInteger(score)) out[key] = score as number;
    }
    return out;
};

/** Public address of the CRM, for the link in the message. */
export function publicBaseUrl(): string {
    const explicit = (process.env.NEXT_PUBLIC_SITE_URL || '').trim().replace(/\/+$/, '');
    if (/^https?:\/\//.test(explicit) && !/localhost|127\.0\.0\.1/.test(explicit)) return explicit;
    const vercel = (process.env.VERCEL_PROJECT_PRODUCTION_URL || '').trim().replace(/\/+$/, '');
    if (vercel) return `https://${vercel.replace(/^https?:\/\//, '')}`;
    return explicit || 'http://localhost:3000';
}
export const surveyLink = (token: string) => `${publicBaseUrl()}/pesquisa/${token}`;

export interface SurveyPageView {
    status: 'open' | 'answered' | 'expired' | 'missing';
    clinic: string;
    logoUrl: string | null;
    intro: string;
    thanks: string;
    patientFirstName: string;
    questions: Array<{ id: string; text: string }>;
    nps: string | null;
    comment: string | null;
    optedOut: boolean;
}

export interface SurveyTodayItem {
    id: string;
    leadId: string | null;
    leadName: string;
    reason: SurveyReason;
    createdAt: string;
    note: string | null;
}
export interface SurveyAlertItem {
    id: string;
    leadId: string | null;
    leadName: string;
    professionalName: string | null;
    answeredAt: string;
    low: Array<{ text: string; score: number }>;
    nps: number | null;
    comment: string | null;
}
export interface LeadSurveyView {
    id: string;
    reason: SurveyReason;
    status: SurveyStatus;
    createdAt: string;
    answeredAt: string | null;
    professionalName: string | null;
    answers: Array<{ text: string; score: number }>;
    nps: number | null;
    comment: string | null;
    alert: 'open' | 'handled' | null;
    alertNote: string | null;
}

/**
 * Patient satisfaction surveys of an organization. The admin client bypasses
 * RLS, so every statement is keyed by organization (or by the random token
 * of the public page); callers check the role first.
 */
export class PatientSurveyService {
    static async settings(organizationId: string): Promise<PatientSurveySettings> {
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('app_settings').select('value')
            .eq('key', PATIENT_SURVEY_SETTINGS_KEY).eq('organization_id', organizationId).maybeSingle();
        return sanitizePatientSurveySettings(error || !data ? null : (data as { value: unknown }).value);
    }

    static async saveSettings(organizationId: string, input: unknown): Promise<{ success: true; value: PatientSurveySettings } | { success: false; error: string }> {
        const value = sanitizePatientSurveySettings(input);
        const supabase = createAdminClient();
        const { error } = await supabase.from('app_settings').upsert({
            key: PATIENT_SURVEY_SETTINGS_KEY, value, organization_id: organizationId, updated_at: new Date().toISOString(),
        }, { onConflict: 'organization_id,key' });
        if (error) return { success: false, error: 'Não foi possível salvar a pesquisa.' };
        return { success: true, value };
    }

    // ── Sending ─────────────────────────────────────────────────────────

    /** Creates a survey for a patient (with the questions as they are now) and tries to send it. */
    private static async create(organizationId: string, settings: PatientSurveySettings, input: {
        leadId: string; reason: SurveyReason; visit: VisitRow | null; createdBy?: string | null; clinic: string;
    }, now = Date.now()): Promise<{ id: string; status: SurveyStatus; note: string | null } | null> {
        const supabase = createAdminClient();
        const token = randomBytes(16).toString('hex');
        const at = new Date(now).toISOString();
        const { data, error } = await supabase.from('patient_surveys').insert([{
            organization_id: organizationId, lead_id: input.leadId, appointment_id: input.visit?.id ?? null, conversation_id: input.visit?.conversation_id ?? null,
            professional_id: input.visit?.professional_id ?? null, professional_name: input.visit?.professional_name ?? null, unit: input.visit?.unit ?? null,
            reason: input.reason, status: 'waiting', token, questions: settings.questions, nps_enabled: settings.nps.enabled, comment_enabled: settings.comment.enabled,
            expires_at: new Date(now + settings.expiresDays * 86_400_000).toISOString(), created_by: input.createdBy ?? null, created_at: at, updated_at: at,
        }]).select(COLUMNS).single();
        // A unique index keeps one automatic survey per appointment when two runs overlap.
        if (error || !data) return null;
        return PatientSurveyService.deliver(organizationId, settings, data as SurveyRow, input.clinic, now);
    }

    /**
     * Sends one survey on WhatsApp: as text inside the 24-hour window, as the
     * approved template outside it. When neither is possible it waits, shown
     * on "Hoje" for the team, and the next runs try again.
     */
    private static async deliver(organizationId: string, settings: PatientSurveySettings, row: SurveyRow, clinic: string, now = Date.now()):
        Promise<{ id: string; status: SurveyStatus; note: string | null }> {
        const supabase = createAdminClient();
        let conversationId = row.conversation_id;
        if (!conversationId && row.lead_id) conversationId = await LeadService.latestConversationId(organizationId, row.lead_id).catch(() => null);
        let outcome: { ok: true } | { ok: false; message: string };
        if (!conversationId) outcome = { ok: false, message: 'Sem conversa de WhatsApp com o paciente.' };
        else {
            const { data: lead } = await supabase.from('leads').select('contact_name,company').eq('id', row.lead_id ?? '').eq('organization_id', organizationId).maybeSingle();
            const name = (lead as { contact_name: string | null; company: string | null } | null)?.contact_name || null;
            const link = surveyLink(row.token);
            outcome = await WhatsAppService.sendAutomated(organizationId, conversationId, {
                text: surveyMessage(settings, { name, clinic, link }),
                template: settings.template.name ? { name: settings.template.name, language: settings.template.language, values: [firstName(name) || 'paciente', link] } : null,
                kind: 'survey',
            }).catch(() => ({ ok: false as const, message: 'Falha inesperada ao enviar.' }));
        }
        const at = new Date(now).toISOString();
        const status: SurveyStatus = outcome.ok ? 'sent' : 'waiting';
        const note = outcome.ok ? null : outcome.message.slice(0, 300);
        if (!outcome.ok && row.lead_id) await AlertService.tryRaise(organizationId, 'survey_failed', { ref: row.id, leadId: row.lead_id });
        await supabase.from('patient_surveys').update({
            status, send_note: note, sent_at: outcome.ok ? at : null, conversation_id: conversationId, updated_at: at,
        }).eq('id', row.id).eq('organization_id', organizationId).eq('status', 'waiting');
        return { id: row.id, status, note };
    }

    /**
     * One organization's run: closes expired links, tries the waiting ones
     * again and creates the surveys due now (first appointment, follow-up,
     * closing), never more than one per patient in the chosen period.
     */
    static async runOrganization(organizationId: string, settings: PatientSurveySettings, now = Date.now()): Promise<{ created: number; sent: number; waiting: number; expired: number }> {
        const counts = { created: 0, sent: 0, waiting: 0, expired: 0 };
        const supabase = createAdminClient();
        const at = new Date(now).toISOString();
        const expired = await supabase.from('patient_surveys').update({ status: 'expired', updated_at: at })
            .eq('organization_id', organizationId).in('status', ['waiting', 'sent']).lt('expires_at', at).select('id');
        counts.expired = expired.data?.length ?? 0;
        if (!settings.enabled) return counts;

        const [scheduling, org, funnelSettings] = await Promise.all([
            SchedulingService.settings(organizationId),
            SettingsService.getOrgSettings(organizationId),
            SettingsService.getLeadFunnelSettings(organizationId),
        ]);
        if (!surveySendingHour(zonedParts(now, scheduling.timeZone).hour)) return counts;
        const clinic = org.name || '';

        // Waiting ones go again: the patient may have written since (window open).
        const { data: waiting } = await supabase.from('patient_surveys').select(COLUMNS)
            .eq('organization_id', organizationId).eq('status', 'waiting').gt('expires_at', at).order('created_at', { ascending: true }).limit(100);
        for (const row of (waiting || []) as SurveyRow[]) {
            const result = await PatientSurveyService.deliver(organizationId, settings, row, clinic, now);
            if (result.status === 'sent') counts.sent++;
        }

        const lookback = new Date(now - SURVEY_LOOKBACK_DAYS * 86_400_000).toISOString();
        const { data: recent } = await supabase.from('appointments').select('id,lead_id,conversation_id,professional_id,professional_name,unit,starts_at,ends_at,attendance')
            .eq('organization_id', organizationId).eq('status', 'confirmed').not('lead_id', 'is', null)
            .gte('ends_at', lookback).lte('ends_at', at).order('ends_at', { ascending: false }).limit(500);
        const latestByLead = new Map<string, VisitRow>();
        for (const row of (recent || []) as VisitRow[]) {
            if (row.attendance === 'no_show' || !row.lead_id || latestByLead.has(row.lead_id)) continue;
            latestByLead.set(row.lead_id, row);
        }

        // Patients who moved to a closing stage in the last days.
        const funnel = resolveLeadFunnel(funnelSettings);
        const closedAt = new Map<string, string>();
        if (settings.triggers.closing) {
            const closingKeys = funnel.stages.filter((stage) => stage.kind === 'closed').map((stage) => stage.key);
            if (closingKeys.length) {
                const { data: events } = await supabase.from('lead_events').select('lead_id,to_status,created_at')
                    .eq('organization_id', organizationId).eq('kind', 'stage').in('to_status', closingKeys).gte('created_at', lookback)
                    .order('created_at', { ascending: false }).limit(300);
                for (const event of (events || []) as Array<{ lead_id: string; to_status: string; created_at: string }>) {
                    if (!closedAt.has(event.lead_id)) closedAt.set(event.lead_id, event.created_at);
                }
            }
        }

        const leadIds = Array.from(new Set([...latestByLead.keys(), ...closedAt.keys()])).slice(0, 400);
        if (!leadIds.length) return counts;
        const [{ data: leads }, { data: visits }, { data: surveys }, { data: optOuts }] = await Promise.all([
            supabase.from('leads').select('id,status').eq('organization_id', organizationId).in('id', leadIds),
            supabase.from('appointments').select('id,lead_id,conversation_id,professional_id,professional_name,unit,starts_at,ends_at,attendance')
                .eq('organization_id', organizationId).eq('status', 'confirmed').in('lead_id', leadIds).lte('ends_at', at)
                .order('ends_at', { ascending: true }).limit(5000),
            supabase.from('patient_surveys').select('lead_id,reason,created_at,status')
                .eq('organization_id', organizationId).in('lead_id', leadIds).neq('status', 'cancelled').order('created_at', { ascending: false }).limit(5000),
            supabase.from('patient_survey_opt_outs').select('lead_id').eq('organization_id', organizationId).in('lead_id', leadIds),
        ]);
        const statusOf = new Map(((leads || []) as Array<{ id: string; status: string }>).map((lead) => [lead.id, lead.status]));
        const visitsOf = new Map<string, VisitRow[]>();
        for (const visit of (visits || []) as VisitRow[]) {
            if (visit.attendance === 'no_show' || !visit.lead_id) continue;
            visitsOf.set(visit.lead_id, [...(visitsOf.get(visit.lead_id) ?? []), visit]);
        }
        const surveysOf = new Map<string, Array<{ reason: string; created_at: string }>>();
        for (const survey of (surveys || []) as Array<{ lead_id: string; reason: string; created_at: string }>) {
            surveysOf.set(survey.lead_id, [...(surveysOf.get(survey.lead_id) ?? []), survey]);
        }
        const optedOut = new Set(((optOuts || []) as Array<{ lead_id: string }>).map((row) => row.lead_id));

        for (const leadId of leadIds) {
            const status = statusOf.get(leadId);
            if (!status) continue;
            const kind = leadStageKind(funnel, status);
            // Leads who never became patients (lost) are not surveyed.
            if (kind === 'lost') continue;
            const leadVisits = visitsOf.get(leadId) ?? [];
            if (!leadVisits.length) continue;
            const latest = leadVisits[leadVisits.length - 1];
            const previous = surveysOf.get(leadId) ?? [];
            const closed = closedAt.get(leadId) ?? null;
            const reason = surveyReasonFor(settings, {
                visits: leadVisits.map((visit) => visit.ends_at),
                latestVisit: latest.ends_at,
                lastSurveyAt: previous[0]?.created_at ?? null,
                closedAt: closed && kind === 'closed' ? closed : null,
                closingSurveyed: Boolean(closed && previous.some((survey) => survey.reason === 'closing' && survey.created_at >= closed)),
                optedOut: optedOut.has(leadId),
            }, now);
            if (!reason) continue;
            const result = await PatientSurveyService.create(organizationId, settings, { leadId, reason, visit: latest, clinic }, now);
            if (!result) continue;
            counts.created++;
            if (result.status === 'sent') counts.sent++;
            else counts.waiting++;
        }
        return counts;
    }

    /** Scheduler entry: every organization that turned the survey on (expired links are closed for all). */
    static async runAll(now = Date.now()): Promise<{ organizations: number; created: number; sent: number; summaries: number }> {
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('app_settings').select('organization_id,value').eq('key', PATIENT_SURVEY_SETTINGS_KEY).limit(5000);
        if (error) throw new Error('Não foi possível carregar as pesquisas.');
        const total = { organizations: 0, created: 0, sent: 0, summaries: 0 };
        const blocked = await OrganizationService.blockedIds(now);
        for (const row of (data || []) as Array<{ organization_id: string; value: unknown }>) {
            if (blocked.has(row.organization_id)) continue;
            const settings = sanitizePatientSurveySettings(row.value);
            try {
                const result = await PatientSurveyService.runOrganization(row.organization_id, settings, now);
                if (settings.enabled) total.organizations++;
                total.created += result.created;
                total.sent += result.sent;
                if (settings.enabled && settings.aiSummary && await PatientSurveyService.summarizePreviousMonth(row.organization_id, now)) total.summaries++;
            } catch {
                console.error('[PatientSurveyService] survey run failed for one organization');
            }
        }
        return total;
    }

    /** The team sends a survey now (from the record), even outside the automatic moments. */
    static async sendNow(organizationId: string, leadId: string, userId: string): Promise<{ ok: true; sent: boolean; note: string | null } | { ok: false; message: string }> {
        const settings = await PatientSurveyService.settings(organizationId);
        const supabase = createAdminClient();
        const { data: lead } = await supabase.from('leads').select('id').eq('id', leadId).eq('organization_id', organizationId).maybeSingle();
        if (!lead) return { ok: false, message: 'Paciente não encontrado.' };
        const { data: opted } = await supabase.from('patient_survey_opt_outs').select('lead_id').eq('organization_id', organizationId).eq('lead_id', leadId).maybeSingle();
        if (opted) return { ok: false, message: 'Este paciente pediu para não receber pesquisas.' };
        const { data: open } = await supabase.from('patient_surveys').select('id').eq('organization_id', organizationId).eq('lead_id', leadId)
            .in('status', ['waiting', 'sent']).gt('expires_at', new Date().toISOString()).limit(1);
        if (open?.length) return { ok: false, message: 'Já existe uma pesquisa aberta para este paciente.' };
        // The latest appointment that was not missed gives the professional and the unit.
        const { data: visits } = await supabase.from('appointments').select('id,lead_id,conversation_id,professional_id,professional_name,unit,starts_at,ends_at,attendance')
            .eq('organization_id', organizationId).eq('lead_id', leadId).eq('status', 'confirmed').lte('ends_at', new Date().toISOString())
            .order('ends_at', { ascending: false }).limit(10);
        const visit = ((visits || []) as VisitRow[]).find((row) => row.attendance !== 'no_show') ?? null;
        const org = await SettingsService.getOrgSettings(organizationId);
        const created = await PatientSurveyService.create(organizationId, settings, { leadId, reason: 'manual', visit, createdBy: userId, clinic: org.name || '' });
        if (!created) return { ok: false, message: 'Não foi possível criar a pesquisa.' };
        return { ok: true, sent: created.status === 'sent', note: created.note };
    }

    /** "Enviar agora" on Hoje: tries a waiting survey again. */
    static async retry(organizationId: string, surveyId: string): Promise<{ ok: true; sent: boolean; note: string | null } | { ok: false; message: string }> {
        const supabase = createAdminClient();
        const { data } = await supabase.from('patient_surveys').select(COLUMNS).eq('id', surveyId).eq('organization_id', organizationId).maybeSingle();
        const row = data as SurveyRow | null;
        if (!row || row.status !== 'waiting') return { ok: false, message: 'Esta pesquisa não está aguardando envio.' };
        if (Date.parse(row.expires_at) < Date.now()) return { ok: false, message: 'O prazo desta pesquisa acabou.' };
        const [settings, org] = await Promise.all([PatientSurveyService.settings(organizationId), SettingsService.getOrgSettings(organizationId)]);
        const result = await PatientSurveyService.deliver(organizationId, settings, row, org.name || '');
        return { ok: true, sent: result.status === 'sent', note: result.note };
    }

    /** The link of a waiting survey, for the team to send another way (e.g. the clinic's phone). */
    static async linkOf(organizationId: string, surveyId: string): Promise<string | null> {
        const supabase = createAdminClient();
        const { data } = await supabase.from('patient_surveys').select('token,status').eq('id', surveyId).eq('organization_id', organizationId).maybeSingle();
        const row = data as { token: string; status: SurveyStatus } | null;
        return row && (row.status === 'waiting' || row.status === 'sent') ? surveyLink(row.token) : null;
    }

    /** "Não enviar": the team drops a waiting survey; it is not counted. */
    static async dismiss(organizationId: string, surveyId: string): Promise<boolean> {
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('patient_surveys').update({ status: 'cancelled', updated_at: new Date().toISOString() })
            .eq('id', surveyId).eq('organization_id', organizationId).in('status', ['waiting', 'sent']).select('id');
        return !error && Boolean(data?.length);
    }

    // ── Public page ─────────────────────────────────────────────────────

    private static async byToken(token: string): Promise<SurveyRow | null> {
        if (!SURVEY_TOKEN.test(token)) return null;
        const supabase = createAdminClient();
        const { data } = await supabase.from('patient_surveys').select(COLUMNS).eq('token', token).maybeSingle();
        return (data as SurveyRow | null) ?? null;
    }

    /** What the patient's page shows. Never the patient's full name or anything about other surveys. */
    static async page(token: string, now = Date.now()): Promise<SurveyPageView> {
        const row = await PatientSurveyService.byToken(token);
        const empty: SurveyPageView = { status: 'missing', clinic: '', logoUrl: null, intro: '', thanks: '', patientFirstName: '', questions: [], nps: null, comment: null, optedOut: false };
        if (!row || row.status === 'cancelled') return empty;
        const supabase = createAdminClient();
        const [settings, org, { data: lead }, { data: opted }] = await Promise.all([
            PatientSurveyService.settings(row.organization_id),
            SettingsService.getOrgSettings(row.organization_id),
            supabase.from('leads').select('contact_name').eq('id', row.lead_id ?? '').eq('organization_id', row.organization_id).maybeSingle(),
            supabase.from('patient_survey_opt_outs').select('lead_id').eq('organization_id', row.organization_id).eq('lead_id', row.lead_id ?? '').maybeSingle(),
        ]);
        const status = row.status === 'answered' ? 'answered' : (row.status === 'expired' || Date.parse(row.expires_at) < now) ? 'expired' : 'open';
        const logo = typeof org.logo_url === 'string' && /^(https:\/\/|data:image\/(png|jpeg|webp|svg\+xml);base64,)/.test(org.logo_url) ? org.logo_url : null;
        return {
            status,
            clinic: org.name || '',
            logoUrl: logo,
            intro: settings.intro,
            thanks: settings.thanks,
            patientFirstName: firstName((lead as { contact_name: string | null } | null)?.contact_name),
            questions: questionsOf(row.questions).map((question) => ({ id: question.id, text: questionText(question, row.professional_name) })),
            nps: row.nps_enabled ? settings.nps.text : null,
            comment: row.comment_enabled ? settings.comment.text : null,
            optedOut: Boolean(opted),
        };
    }

    /** The patient's answer. Once only, before the link expires. A low rating opens an alert for administrators. */
    static async submit(token: string, input: unknown, now = Date.now()): Promise<{ ok: true; thanks: string } | { ok: false; message: string }> {
        const row = await PatientSurveyService.byToken(token);
        if (!row || row.status === 'cancelled') return { ok: false, message: 'Pesquisa não encontrada.' };
        if (row.status === 'answered') return { ok: false, message: 'Esta pesquisa já foi respondida. Obrigado!' };
        if (row.status === 'expired' || Date.parse(row.expires_at) < now) return { ok: false, message: 'O prazo para responder esta pesquisa terminou.' };
        const answers = sanitizeSurveyAnswers(input, { questions: questionsOf(row.questions), nps: row.nps_enabled, comment: row.comment_enabled });
        if (!answers.ok) return answers;
        const settings = await PatientSurveyService.settings(row.organization_id);
        const low = isLowAnswer(settings, answers.value);
        const at = new Date(now).toISOString();
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('patient_surveys').update({
            status: 'answered', answered_at: at, scores: answers.value.scores, nps: answers.value.nps, comment: answers.value.comment,
            alert_status: low ? 'open' : null, updated_at: at,
        }).eq('id', row.id).eq('organization_id', row.organization_id).in('status', ['waiting', 'sent']).select('id');
        if (error) return { ok: false, message: 'Não foi possível registrar sua resposta. Tente de novo.' };
        if (!data?.length) return { ok: false, message: 'Esta pesquisa já foi respondida. Obrigado!' };
        // A low rating reaches the administrators in the alert center and on Hoje.
        if (low) await AlertService.tryRaise(row.organization_id, 'survey_low_score', { ref: row.id, leadId: row.lead_id });
        return { ok: true, thanks: settings.thanks };
    }

    /** "Não quero receber pesquisas" on the page. */
    static async optOutByToken(token: string): Promise<boolean> {
        const row = await PatientSurveyService.byToken(token);
        if (!row?.lead_id) return false;
        return PatientSurveyService.setOptOut(row.organization_id, row.lead_id, true, 'patient', null);
    }

    static async setOptOut(organizationId: string, leadId: string, optedOut: boolean, source: 'patient' | 'team', userId: string | null): Promise<boolean> {
        const supabase = createAdminClient();
        if (!optedOut) {
            const { error } = await supabase.from('patient_survey_opt_outs').delete().eq('organization_id', organizationId).eq('lead_id', leadId);
            return !error;
        }
        const { data: lead } = await supabase.from('leads').select('id').eq('id', leadId).eq('organization_id', organizationId).maybeSingle();
        if (!lead) return false;
        const { error } = await supabase.from('patient_survey_opt_outs').upsert({ organization_id: organizationId, lead_id: leadId, source, created_by: userId }, { onConflict: 'organization_id,lead_id', ignoreDuplicates: true });
        if (error) return false;
        // Open links of this patient stop counting.
        await supabase.from('patient_surveys').update({ status: 'cancelled', updated_at: new Date().toISOString() })
            .eq('organization_id', organizationId).eq('lead_id', leadId).eq('status', 'waiting');
        return true;
    }

    // ── Team screens ────────────────────────────────────────────────────

    private static async names(organizationId: string, leadIds: string[]): Promise<Map<string, string>> {
        const names = new Map<string, string>();
        const ids = Array.from(new Set(leadIds)).filter(Boolean);
        if (!ids.length) return names;
        const supabase = createAdminClient();
        const { data } = await supabase.from('leads').select('id,contact_name,company').eq('organization_id', organizationId).in('id', ids);
        for (const lead of (data || []) as Array<{ id: string; contact_name: string | null; company: string | null }>) {
            names.set(lead.id, (lead.contact_name || lead.company || 'Paciente').replace(/\s*\(simulado\)$/, '').trim() || 'Paciente');
        }
        return names;
    }

    /** Surveys waiting to be sent (the 24-hour window was closed), for "Hoje". */
    static async waitingForTeam(organizationId: string, now = Date.now(), limit = 10): Promise<SurveyTodayItem[]> {
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('patient_surveys').select('id,lead_id,reason,created_at,send_note')
            .eq('organization_id', organizationId).eq('status', 'waiting').gt('expires_at', new Date(now).toISOString())
            .order('created_at', { ascending: true }).limit(limit);
        if (error) throw new Error('Não foi possível carregar as pesquisas.');
        const rows = (data || []) as Array<{ id: string; lead_id: string | null; reason: SurveyReason; created_at: string; send_note: string | null }>;
        const names = await PatientSurveyService.names(organizationId, rows.map((row) => row.lead_id ?? ''));
        return rows.map((row) => ({ id: row.id, leadId: row.lead_id, leadName: names.get(row.lead_id ?? '') ?? 'Paciente', reason: row.reason, createdAt: row.created_at, note: row.send_note }));
    }

    /** Low ratings nobody handled yet, for administrators on "Hoje". */
    static async openAlerts(organizationId: string, limit = 10): Promise<SurveyAlertItem[]> {
        const supabase = createAdminClient();
        const [settings, { data, error }] = await Promise.all([
            PatientSurveyService.settings(organizationId),
            supabase.from('patient_surveys').select(COLUMNS).eq('organization_id', organizationId).eq('alert_status', 'open')
                .order('answered_at', { ascending: false }).limit(limit),
        ]);
        if (error) throw new Error('Não foi possível carregar os alertas.');
        const rows = (data || []) as SurveyRow[];
        const names = await PatientSurveyService.names(organizationId, rows.map((row) => row.lead_id ?? ''));
        return rows.map((row) => {
            const scores = scoresOf(row.scores);
            return {
                id: row.id, leadId: row.lead_id, leadName: names.get(row.lead_id ?? '') ?? 'Paciente', professionalName: row.professional_name, answeredAt: row.answered_at ?? row.created_at,
                low: questionsOf(row.questions).filter((question) => (scores[question.id] ?? 99) <= settings.alertMaxScore)
                    .map((question) => ({ text: questionText(question, row.professional_name), score: scores[question.id] })),
                nps: row.nps, comment: row.comment,
            };
        });
    }

    /** "Marcar como resolvido": the administrator called the patient (optional note). */
    static async handleAlert(organizationId: string, surveyId: string, userId: string, note: string | null): Promise<boolean> {
        const supabase = createAdminClient();
        const at = new Date().toISOString();
        const { data, error } = await supabase.from('patient_surveys').update({
            alert_status: 'handled', alert_handled_by: userId, alert_handled_at: at, alert_note: note ? note.trim().slice(0, 500) || null : null, updated_at: at,
        }).eq('id', surveyId).eq('organization_id', organizationId).eq('alert_status', 'open').select('id');
        const handled = !error && Boolean(data?.length);
        if (handled) await AlertService.tryResolve(organizationId, 'survey_low_score', [surveyId]);
        return handled;
    }

    /**
     * Patients whose answer since the given time had a low rating, for the
     * "Paciente em risco" warning on Hoje.
     */
    static async lowScoreLeadIds(organizationId: string, sinceIso: string): Promise<string[]> {
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('patient_surveys').select('lead_id')
            .eq('organization_id', organizationId).not('alert_status', 'is', null).gte('answered_at', sinceIso).limit(1000);
        if (error) return [];
        return Array.from(new Set(((data || []) as Array<{ lead_id: string | null }>).map((row) => row.lead_id).filter((id): id is string => Boolean(id))));
    }

    /** Surveys of one patient for the record (administrators only). */
    static async forLead(organizationId: string, leadId: string): Promise<{ surveys: LeadSurveyView[]; optedOut: boolean }> {
        const supabase = createAdminClient();
        const [{ data, error }, { data: opted }] = await Promise.all([
            supabase.from('patient_surveys').select(COLUMNS).eq('organization_id', organizationId).eq('lead_id', leadId)
                .neq('status', 'cancelled').order('created_at', { ascending: false }).limit(30),
            supabase.from('patient_survey_opt_outs').select('lead_id').eq('organization_id', organizationId).eq('lead_id', leadId).maybeSingle(),
        ]);
        if (error) throw new Error('Não foi possível carregar as pesquisas.');
        return {
            optedOut: Boolean(opted),
            surveys: ((data || []) as SurveyRow[]).map((row) => {
                const scores = scoresOf(row.scores);
                return {
                    id: row.id, reason: row.reason, status: row.status, createdAt: row.created_at, answeredAt: row.answered_at, professionalName: row.professional_name,
                    answers: questionsOf(row.questions).filter((question) => scores[question.id] !== undefined).map((question) => ({ text: questionText(question, row.professional_name), score: scores[question.id] })),
                    nps: row.nps, comment: row.comment, alert: row.alert_status, alertNote: row.alert_note,
                };
            }),
        };
    }

    /** Rows of the period for the report. */
    static async reportRows(organizationId: string, fromIso: string, toIso?: string): Promise<SurveyReportRow[]> {
        const supabase = createAdminClient();
        const rows: SurveyRow[] = [];
        const page = 1000;
        for (let from = 0; from < 10_000; from += page) {
            let query = supabase.from('patient_surveys').select(COLUMNS).eq('organization_id', organizationId).gte('created_at', fromIso);
            if (toIso) query = query.lt('created_at', toIso);
            const { data, error } = await query.order('created_at', { ascending: false }).range(from, from + page - 1);
            if (error) throw new Error('Não foi possível carregar as pesquisas.');
            rows.push(...((data || []) as SurveyRow[]));
            if (!data || data.length < page) break;
        }
        const names = await PatientSurveyService.names(organizationId, rows.map((row) => row.lead_id ?? ''));
        return rows.map((row) => ({
            id: row.id, leadId: row.lead_id, leadName: row.lead_id ? names.get(row.lead_id) ?? null : null,
            professionalId: row.professional_id, professionalName: row.professional_name, unit: row.unit, reason: row.reason, status: row.status,
            createdAt: row.created_at, answeredAt: row.answered_at, questions: questionsOf(row.questions), scores: scoresOf(row.scores),
            nps: row.nps, comment: row.comment, alert: row.alert_status,
        }));
    }

    static async report(organizationId: string, days: number, now = Date.now()): Promise<{ report: SurveyReport; settings: PatientSurveySettings; timeZone: string }> {
        const [settings, scheduling] = await Promise.all([PatientSurveyService.settings(organizationId), SchedulingService.settings(organizationId)]);
        const rows = await PatientSurveyService.reportRows(organizationId, new Date(now - days * 86_400_000).toISOString());
        return { report: buildSurveyReport(rows, settings, scheduling.timeZone), settings, timeZone: scheduling.timeZone };
    }

    // ── Monthly summary ─────────────────────────────────────────────────

    static async summaries(organizationId: string, limit = 12): Promise<Array<{ month: string; summary: string; comments: number; generatedAt: string }>> {
        const supabase = createAdminClient();
        const { data } = await supabase.from('patient_survey_summaries').select('month,summary,comments,generated_at')
            .eq('organization_id', organizationId).order('month', { ascending: false }).limit(limit);
        return ((data || []) as Array<{ month: string; summary: string; comments: number; generated_at: string }>)
            .map((row) => ({ month: row.month, summary: row.summary, comments: row.comments, generatedAt: row.generated_at }));
    }

    /**
     * The AI's summary of one month's comments, with the organization's own
     * AI connection. Only the comments and their ratings go, never names.
     */
    static async summarize(organizationId: string, month: string, userId: string | null): Promise<{ ok: true; summary: string; comments: number } | { ok: false; message: string }> {
        if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return { ok: false, message: 'Mês inválido.' };
        const scheduling = await SchedulingService.settings(organizationId);
        const bounds = monthBounds(month, scheduling.timeZone);
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('patient_surveys').select('scores,nps,comment')
            .eq('organization_id', organizationId).eq('status', 'answered').not('comment', 'is', null)
            .gte('answered_at', bounds.from).lt('answered_at', bounds.to).order('answered_at', { ascending: true }).limit(500);
        if (error) return { ok: false, message: 'Não foi possível carregar os comentários.' };
        const rows = ((data || []) as Array<{ scores: unknown; nps: number | null; comment: string | null }>).map((row) => ({ scores: scoresOf(row.scores), nps: row.nps, comment: row.comment }));
        if (!rows.length) return { ok: false, message: 'Nenhum comentário neste mês.' };
        const reply = await ServiceAgentLlmService.reply(organizationId, SURVEY_SUMMARY_INSTRUCTIONS, [{ role: 'user', content: summaryInput(month, rows) }]);
        if (!reply.ok) return { ok: false, message: reply.message };
        const summary = reply.text.trim().slice(0, 6000);
        const { error: saveError } = await supabase.from('patient_survey_summaries').upsert({
            organization_id: organizationId, month, summary, comments: rows.length, generated_by: userId, generated_at: new Date().toISOString(),
        }, { onConflict: 'organization_id,month' });
        if (saveError) return { ok: false, message: 'Não foi possível guardar o resumo.' };
        return { ok: true, summary, comments: rows.length };
    }

    /** On the scheduler: the previous month's summary, once, when there were comments. */
    static async summarizePreviousMonth(organizationId: string, now = Date.now()): Promise<boolean> {
        const scheduling = await SchedulingService.settings(organizationId);
        const month = previousMonth(localMonth(now, scheduling.timeZone));
        const supabase = createAdminClient();
        const { data: existing } = await supabase.from('patient_survey_summaries').select('month').eq('organization_id', organizationId).eq('month', month).maybeSingle();
        if (existing) return false;
        const result = await PatientSurveyService.summarize(organizationId, month, null);
        return result.ok;
    }
}
