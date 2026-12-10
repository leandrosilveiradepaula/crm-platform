import { createAdminClient } from '@/lib/supabase/admin';
import { SchedulingService } from './SchedulingService';
import { SettingsService } from './SettingsService';
import { PatientSurveyService } from './PatientSurveyService';
import { ServiceAgentLlmService } from './ServiceAgentLlmService';
import { resolveLeadFunnel } from '../config/lead-funnel';
import { agendaDays, freeWindows, parseAgendaDate, type AgendaAppointment } from '../config/agenda';
import { seriesHolesIn, zonedParts, type SchedulingSettings } from '../config/scheduling';
import {
    OWNER_DASHBOARD_RULES, OWNER_INSIGHTS_INSTRUCTIONS, computeOwnerDashboard, insightsInput, parseInsights,
    type DashboardEvent, type DashboardFreeWindow, type DashboardLead, type OwnerDashboard,
} from '../config/owner-dashboard';

const DAY = 86_400_000;
const INSIGHTS_KEY = 'owner_dashboard_insights';
/** After a failed AI attempt, wait this long before trying again (the TV refreshes every 5 minutes). */
const RETRY_MS = 60 * 60_000;
const AI_TIMEOUT_MS = 45_000;

export interface DashboardInsights {
    items: string[];
    /** ai: written by the organization's AI today; rules: computed observations (AI off or unavailable). */
    source: 'ai' | 'rules';
    generatedAt: string | null;
}

interface StoredInsights { day: string; items: string[]; source: 'ai' | 'rules'; generatedAt: string; attemptAt: string }

const localDay = (now: number, timeZone: string) => {
    const parts = zonedParts(now, timeZone);
    return `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`;
};

export class OwnerDashboardService {
    /** Every lead of the organization (status, origin, arrival) and the journey history since `since`. Paged. */
    private static async journey(organizationId: string, since: string) {
        const supabase = createAdminClient();
        const page = 1000;
        const leads: DashboardLead[] = [];
        for (let from = 0; from < 30_000; from += page) {
            const { data, error } = await supabase.from('leads').select('id,status,source,origin,utm_source,utm_medium,lost_reason,created_at')
                .eq('organization_id', organizationId).order('created_at', { ascending: true }).order('id', { ascending: true }).range(from, from + page - 1);
            if (error) throw new Error('Não foi possível carregar a jornada.');
            leads.push(...((data || []) as DashboardLead[]));
            if (!data || data.length < page) break;
        }
        const events: DashboardEvent[] = [];
        for (let from = 0; from < 100_000; from += page) {
            const { data, error } = await supabase.from('lead_events').select('lead_id,kind,from_status,to_status,created_at')
                .eq('organization_id', organizationId).in('kind', ['created', 'stage']).gte('created_at', since)
                .order('created_at', { ascending: true }).order('id', { ascending: true }).range(from, from + page - 1);
            if (error) throw new Error('Não foi possível carregar a jornada.');
            events.push(...((data || []) as DashboardEvent[]));
            if (!data || data.length < page) break;
        }
        return { leads, events };
    }

    /**
     * The next 7 days of the official agenda: appointments and free time.
     * The Clínica Total gives its own free slots; the CRM agenda computes
     * them from the opening hours, telling one-off holes of a fixed weekly
     * patient from time free every week.
     */
    private static async agenda(organizationId: string, settings: SchedulingSettings, now: number) {
        const today = localDay(now, settings.timeZone);
        if (!parseAgendaDate(today)) return null;
        const days = agendaDays(today, settings, now).slice(0, OWNER_DASHBOARD_RULES.agendaDays);
        if (!days.length) return null;
        const from = new Date(now).toISOString();
        const to = new Date(days[days.length - 1].to).toISOString();
        const read = await SchedulingService.agendaBetween(organizationId, settings, from, to, { free: true, now });
        const appointments = read.appointments as AgendaAppointment[];
        let free: DashboardFreeWindow[];
        if (read.free) {
            free = read.free.map((window) => ({ ...window }));
        } else {
            const series = await SchedulingService.activeSeries(organizationId, settings.timeZone, now).catch(() => []);
            free = days.flatMap((day) => freeWindows(settings, day, appointments, now, read.blocks)).map((window) => ({
                ...window,
                kind: seriesHolesIn(series, { professionalId: window.professionalId, start: Date.parse(window.start), end: Date.parse(window.end) }, settings.timeZone).length
                    ? 'single_date' as const : 'every_week' as const,
            }));
        }
        return {
            appointments: appointments.map((item) => ({ start: item.start, end: item.end, status: item.status, professionalId: item.professionalId ?? null, professionalName: item.professionalName })),
            free,
        };
    }

    /** Everything the TV shows, for one organization. Each source fails on its own. */
    static async load(organizationId: string, now = Date.now()): Promise<{ dashboard: OwnerDashboard; agendaFailed: boolean }> {
        const [settings, funnelSettings] = await Promise.all([
            SchedulingService.settings(organizationId),
            SettingsService.getLeadFunnelSettings(organizationId),
        ]);
        const funnel = resolveLeadFunnel(funnelSettings);
        const since = new Date(now - 200 * DAY).toISOString();
        const hasAgenda = settings.provider !== 'none';
        const [journey, attendance, agenda, survey] = await Promise.all([
            OwnerDashboardService.journey(organizationId, since),
            hasAgenda ? SchedulingService.attendanceRows(organizationId, new Date(now - 185 * DAY).toISOString()).catch(() => null) : Promise.resolve(null),
            hasAgenda ? OwnerDashboardService.agenda(organizationId, settings, now).catch(() => null) : Promise.resolve(null),
            PatientSurveyService.report(organizationId, 90, now).then((value) => value.report, () => null),
        ]);
        const professionals = settings.professionals.map((professional) => {
            const durations = settings.services.filter((service) => professional.serviceIds.includes(service.id)).map((service) => service.durationMinutes).filter((value) => value > 0);
            return { id: professional.id, name: professional.name, units: professional.units, slotMinutes: durations.length ? Math.min(...durations) : OWNER_DASHBOARD_RULES.defaultSlotMinutes };
        });
        const dashboard = computeOwnerDashboard({
            now, timeZone: settings.timeZone, funnel,
            leads: journey.leads, events: journey.events,
            attendance, agenda, professionals, survey,
            partialAttendance: settings.provider !== 'crm',
        });
        return { dashboard, agendaFailed: hasAgenda && !agenda };
    }

    /**
     * "O que a IA percebeu hoje": written once a day by the organization's
     * own AI connection from the numbers of the screen (never names), and
     * kept for the day. Without AI, or while it fails, the computed
     * observations show instead.
     */
    static async insights(organizationId: string, dashboard: OwnerDashboard, now = Date.now()): Promise<DashboardInsights> {
        const supabase = createAdminClient();
        const today = localDay(now, dashboard.timeZone);
        const rules: DashboardInsights = { items: dashboard.facts.slice(0, 5), source: 'rules', generatedAt: null };
        const { data } = await supabase.from('app_settings').select('value').eq('organization_id', organizationId).eq('key', INSIGHTS_KEY).maybeSingle();
        const stored = (data?.value ?? null) as StoredInsights | null;
        if (stored?.day === today && stored.source === 'ai' && Array.isArray(stored.items)) {
            return { items: stored.items, source: 'ai', generatedAt: stored.generatedAt };
        }
        if (stored?.day === today && now - Date.parse(stored.attemptAt) < RETRY_MS) return rules;
        // Too little to say: no AI call.
        if (dashboard.kpis.newContacts.value + dashboard.kpis.activePatients === 0) return rules;

        const attempt = await Promise.race([
            ServiceAgentLlmService.reply(organizationId, OWNER_INSIGHTS_INSTRUCTIONS, [{ role: 'user', content: insightsInput(dashboard) }]),
            new Promise<{ ok: false; message: string }>((resolve) => setTimeout(() => resolve({ ok: false, message: 'timeout' }), AI_TIMEOUT_MS)),
        ]).catch(() => ({ ok: false as const, message: 'error' }));
        const items = attempt.ok ? parseInsights(attempt.text) : null;
        const value: StoredInsights = items
            ? { day: today, items, source: 'ai', generatedAt: new Date(now).toISOString(), attemptAt: new Date(now).toISOString() }
            : { day: today, items: rules.items, source: 'rules', generatedAt: new Date(now).toISOString(), attemptAt: new Date(now).toISOString() };
        await supabase.from('app_settings').upsert({ key: INSIGHTS_KEY, value, organization_id: organizationId, updated_at: new Date(now).toISOString() }, { onConflict: 'organization_id,key' });
        return items ? { items, source: 'ai', generatedAt: value.generatedAt } : rules;
    }
}
