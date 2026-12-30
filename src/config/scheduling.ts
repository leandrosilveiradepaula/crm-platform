/**
 * Scheduling: what the organization offers (services, professionals, weekly
 * hours) and the free slots that follow from it. The official agenda is an
 * external system reached through a provider; until a real one is connected,
 * the simulated provider books against the CRM's own appointment records.
 * Pure helpers only: nothing here touches the database or the network.
 */

export const SCHEDULING_SETTINGS_KEY = 'scheduling';
export const SCHEDULING_PROVIDERS = ['none', 'simulated', 'crm', 'clinica_total'] as const;
export type SchedulingProviderId = typeof SCHEDULING_PROVIDERS[number];
export const SCHEDULING_PROVIDER_LABELS: Readonly<Record<SchedulingProviderId, string>> = Object.freeze({
    none: 'Nenhuma',
    simulated: 'Agenda simulada (para testes)',
    crm: 'Agenda do CRM',
    clinica_total: 'Clínica Total',
});
export const SCHEDULING_PROVIDER_DESCRIPTIONS: Readonly<Record<SchedulingProviderId, string>> = Object.freeze({
    none: 'O CRM não mostra horários nem agenda.',
    simulated: 'Para testar: agenda só contatos do simulador, nada chega a pessoas reais.',
    crm: 'A agenda oficial é a do próprio CRM. A equipe, o assistente e os profissionais marcam e acompanham tudo aqui.',
    clinica_total: 'A agenda oficial é o Clínica Total. O CRM marca e consulta por lá quando a conexão estiver ativa; até lá, os pedidos ficam com a recepção.',
});

/**
 * Agendas whose records live in the CRM's own table: the simulated one
 * (tests) and the CRM agenda (official). An external agenda answers for its
 * own records through its provider.
 */
export function agendaIsLocal(provider: SchedulingProviderId): provider is 'simulated' | 'crm' {
    return provider === 'simulated' || provider === 'crm';
}

/** An official agenda that books real people (not off, not the test agenda). */
export function isRealAgenda(provider: SchedulingProviderId): provider is 'crm' | 'clinica_total' {
    return provider === 'crm' || provider === 'clinica_total';
}

/** Online or in person, per appointment; null when nobody said. */
export const APPOINTMENT_MODALITIES = ['in_person', 'online'] as const;
export type AppointmentModality = typeof APPOINTMENT_MODALITIES[number];
export const APPOINTMENT_MODALITY_LABELS: Readonly<Record<AppointmentModality, string>> = Object.freeze({ in_person: 'Presencial', online: 'Online' });
/** Where an in-person session happens: the clinic's premises or the professional's own office (empty = clinic). */
export const APPOINTMENT_PLACES = ['clinic', 'professional_office'] as const;
export type AppointmentPlace = typeof APPOINTMENT_PLACES[number];
export const APPOINTMENT_PLACE_LABELS: Readonly<Record<AppointmentPlace, string>> = Object.freeze({ clinic: 'Clínica', professional_office: 'Consultório do profissional' });
export function isAppointmentPlace(value: unknown): value is AppointmentPlace {
    return typeof value === 'string' && (APPOINTMENT_PLACES as readonly string[]).includes(value);
}
export function isAppointmentModality(value: unknown): value is AppointmentModality {
    return typeof value === 'string' && (APPOINTMENT_MODALITIES as readonly string[]).includes(value);
}

export const SCHEDULING_LIMITS = {
    services: 20, professionals: 60, intervalsPerDay: 6, name: 80,
    minDuration: 15, maxDuration: 240, maxNoticeHours: 168, maxHorizonDays: 60, slots: 40, agentSlots: 12, maxRotationDays: 30,
} as const;
export const SCHEDULING_DURATIONS = [30, 45, 50, 60, 90, 120, 180, 210, 240] as const;
export const WEEKDAY_LABELS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'] as const;

/** `details` (for whom, modality, price) is what the assistant tells people about the service. */
export interface SchedulingServiceItem {
    id: string; name: string; durationMinutes: number; details?: string;
    /** Group: several patients in the same session, attended by `staffPerSession` professionals. Missing: individual. */
    format?: ServiceFormat;
    /** Group only: most patients in one session; null: not set. */
    capacity?: number | null;
    /** Group only: professionals attending each session. */
    staffPerSession?: number;
    /** Price in reais; null: not set. `pricePeriod` says if it is per session or per month. */
    price?: number | null;
    pricePeriod?: ServicePricePeriod;
    /** Service that must come first (e.g. the evaluation done only by some professionals); null: none. */
    requiresServiceId?: string | null;
    /** Group only: weekly sessions (turns), Sunday first; null: the clinic's hours. */
    sessionHours?: TimeInterval[][] | null;
    /**
     * Health plans that cover this service and their value; `price` above is
     * the private (particular) value. A plan missing here does not cover it.
     */
    planPrices?: ServicePlanPrice[];
}
/** One health plan/service pair; this is the amount the insurer pays the clinic for one session. */
export interface ServicePlanPrice {
    planId: string;
    clinicSessionPrice: number | null;
}
/** A health plan (convênio) the clinic accepts: Configurações → Agenda → Planos de saúde. */
export interface HealthPlan {
    id: string; name: string; coveragePending?: boolean; copayInPix?: boolean;
    /** What this plan asks of the patient or the team (Configurações → Agenda → Planos de saúde). */
    requiresCard?: boolean;
    requiresPassword?: boolean;
    /** One token per session, informed by the Recepção before the session is billed. */
    requiresToken?: boolean;
    /** A medical referral (encaminhamento) with CID and signature, checked before the first sessions. */
    requiresReferral?: boolean;
    /** Sessions the plan pays per calendar month for one patient; null/absent: no limit. */
    monthlySessionLimit?: number | null;
    /** Days after the plan start date during which the service is not covered (carência). */
    waitingPeriods?: HealthPlanWaitingPeriod[];
    /** Days after a session within which the plan is expected to pay the clinic; later it shows as overdue. Absent: no deadline. */
    paymentDeadlineDays?: number;
}
export interface HealthPlanWaitingPeriod { serviceId: string; days: number }
export const HEALTH_PLAN_LIMITS = { plans: 40, monthlySessions: 99, waitingDays: 720, waitingPeriods: 20, paymentDays: 365 } as const;
export const SERVICE_DETAILS_MAX = 400;
export const SERVICE_FORMATS = ['individual', 'group'] as const;
export type ServiceFormat = typeof SERVICE_FORMATS[number];
export const SERVICE_FORMAT_LABELS: Readonly<Record<ServiceFormat, string>> = Object.freeze({ individual: 'Individual', group: 'Em grupo' });
export const SERVICE_PRICE_PERIODS = ['session', 'month'] as const;
export type ServicePricePeriod = typeof SERVICE_PRICE_PERIODS[number];
export const SERVICE_PRICE_PERIOD_LABELS: Readonly<Record<ServicePricePeriod, string>> = Object.freeze({ session: 'por sessão', month: 'por mês' });
export const SERVICE_LIMITS = { capacity: 50, staff: 10, price: 100_000 } as const;

/** "R$ 1.800,00" */
export const formatPrice = (value: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(value);

/** Plan's payment to the clinic for a service/session (null: particular); undefined: the plan does not cover it. */
export function servicePriceFor(service: Pick<SchedulingServiceItem, 'price' | 'planPrices'>, planId: string | null): number | null | undefined {
    if (!planId) return typeof service.price === 'number' ? service.price : null;
    const entry = (service.planPrices ?? []).find((item) => item.planId === planId);
    return entry ? entry.clinicSessionPrice : undefined;
}

/**
 * Values of a service, particular first, then each plan that covers it:
 * "Particular: R$ 150,00 por sessão; Unimed: R$ 90,00; Cassi: valor a confirmar".
 * Empty when nothing is set.
 */
export function servicePriceLines(service: Pick<SchedulingServiceItem, 'price' | 'pricePeriod' | 'planPrices'>, plans: readonly HealthPlan[] = []): { label: string; value: string; planId: string | null }[] {
    const period = SERVICE_PRICE_PERIOD_LABELS[service.pricePeriod ?? 'session'];
    const lines: { label: string; value: string; planId: string | null }[] = [];
    if (typeof service.price === 'number') lines.push({ label: 'Particular', value: `${formatPrice(service.price)} ${period}`, planId: null });
    for (const plan of plans) {
        const entry = (service.planPrices ?? []).find((item) => item.planId === plan.id);
        if (!entry) {
            if (plan.coveragePending) lines.push({ label: plan.name, value: 'cobertura e valor a confirmar com a equipe', planId: plan.id });
            continue;
        }
        lines.push({
            label: plan.name,
            value: plan.copayInPix === true
                ? typeof entry.clinicSessionPrice === 'number' ? `Pix do paciente: ${formatPrice(entry.clinicSessionPrice)} por sessão (mesmo valor pago pelo plano)` : 'valor da coparticipação a confirmar com a equipe'
                : 'Pix do paciente: não cobra o valor pago pelo plano',
            planId: plan.id,
        });
    }
    return lines;
}

/** What the team and the assistant should know about a service beyond its name, in one line. */
export function serviceFacts(service: SchedulingServiceItem, services: readonly Pick<SchedulingServiceItem, 'id' | 'name'>[] = [], plans: readonly HealthPlan[] = []): string {
    const parts: string[] = [];
    const minutes = service.durationMinutes;
    parts.push(minutes >= 180 ? `dura um turno (${minutes} min)` : `${minutes} min`);
    if (service.format === 'group') {
        const group = ['em grupo'];
        if (service.capacity) group.push(`até ${service.capacity} pacientes por sessão`);
        if (service.staffPerSession) group.push(`${service.staffPerSession} ${service.staffPerSession === 1 ? 'profissional' : 'profissionais'} por sessão`);
        parts.push(group.join(', '));
    }
    if (plans.length) {
        const values = servicePriceLines(service, plans);
        if (values.length) parts.push(values.map((line) => `${line.label}: ${line.value}`).join('; '));
    } else if (typeof service.price === 'number') parts.push(`${formatPrice(service.price)} ${SERVICE_PRICE_PERIOD_LABELS[service.pricePeriod ?? 'session']}`);
    const first = service.requiresServiceId ? services.find((item) => item.id === service.requiresServiceId) : null;
    if (first) parts.push(`antes, é preciso fazer ${first.name}`);
    return parts.join('; ');
}

/** Where the clinic attends. The one list of units: the agenda, the assistant and Respostas prontas read it. */
export const CLINIC_UNIT_MODALITIES = ['in_person', 'online', 'both'] as const;
export type ClinicUnitModality = typeof CLINIC_UNIT_MODALITIES[number];
export const CLINIC_UNIT_MODALITY_LABELS: Readonly<Record<ClinicUnitModality, string>> = Object.freeze({
    in_person: 'Presencial', online: 'On-line', both: 'Presencial e on-line',
});
export interface ClinicUnit {
    name: string;
    address: string;
    modality: ClinicUnitModality;
    hours: string;
    /** Never offered to the general public; `rule` says who may go. */
    restricted: boolean;
    rule: string;
}
export const CLINIC_UNIT_LIMITS = { units: 10, address: 200, hours: 200, rule: 300 } as const;

/**
 * A room of a unit. In-person sessions at the clinic take a room for their whole time, so the agenda
 * only offers a time while a room is free. No `serviceIds` means any service; an inactive room (maintenance)
 * is never used but keeps its history.
 */
export interface ClinicRoom { id: string; name: string; unit: string; serviceIds: string[]; active: boolean }
export const CLINIC_ROOM_LIMITS = { rooms: 60, name: 60 } as const;
export interface RoomBusy { roomId: string; start: string; end: string }
/**
 * Who attends. `units` (names from Agente de IA → Unidades) and the age range
 * pick the professional of a first appointment; empty means no restriction.
 */
export interface SchedulingProfessional {
    id: string;
    name: string;
    serviceIds: string[];
    /** WhatsApp of the professional: when it writes to the clinic, the team answers, never the assistant. */
    phone: string;
    units: string[];
    /** Youngest and oldest age attended, in years; null leaves that end open. */
    ageMin: number | null;
    ageMax: number | null;
    /** Code of the same professional in the Clínica Total (codigo_profissional); null when not linked. */
    clinicaTotalId: number | null;
    /** Psicóloga, Psiquiatra, Fonoaudióloga… (shown to the team). */
    profession: string;
    /** Off: keeps the agenda of current patients, but is never offered to a new person. */
    acceptsNewPatients: boolean;
    /** Attends online from this age (years); null: does not attend online. */
    onlineMinAge: number | null;
    /** Fixed https link of the professional's video room, sent to online appointments. */
    videoUrl?: string | null;
    /** Off: attends only online, never at a unit. */
    attendsInPerson: boolean;
    /** Ages the professional prefers: chosen first among those who match, never a restriction. Null leaves that end open; both null: no preference. */
    preferredAgeMin: number | null;
    preferredAgeMax: number | null;
    /** Free notes for the team ("Experiência com autismo", "Adultos a confirmar"…). */
    notes: string;
    /** Weekly hours of this professional, Sunday first; null: follows the clinic's hours. */
    hours: TimeInterval[][] | null;
    /**
     * Health plans this professional attends. Missing or null: all of them,
     * including plans added later (the usual case); a list: only those.
     */
    healthPlanIds?: string[] | null;
    /** Rooms this professional prefers (one per unit); tried first when a room is picked automatically. */
    preferredRoomIds: string[];
    /** Own hours online and at the professional's office; null follows the clinic's grid of that place. */
    placeHours?: PlaceHours;
}
export const PROFESSIONAL_NOTES_MAX = 500;
/** A unit offered only to a specific public (e.g. children in institutional care): never to the general public. */
export interface RestrictedUnit { name: string; rule: string }
export const PROFESSIONAL_MAX_AGE = 120;
/** A professional just added: takes new patients, no online, no preference. */
export const newProfessional = (id: string, name: string, serviceIds: string[], clinicaTotalId: number | null = null): SchedulingProfessional => ({
    id, name, serviceIds, phone: '', units: [], ageMin: null, ageMax: null, clinicaTotalId,
    profession: '', acceptsNewPatients: true, attendsInPerson: true, onlineMinAge: null, preferredAgeMin: null, preferredAgeMax: null, notes: '', hours: null, healthPlanIds: null, preferredRoomIds: [],
});
/** The professional attends this plan (every plan unless a list was chosen). */
export const attendsPlan = (professional: Pick<SchedulingProfessional, 'healthPlanIds'>, planId: string) =>
    !Array.isArray(professional.healthPlanIds) || professional.healthPlanIds.includes(planId);
/** Choosing all current plans restores the default of accepting future plans too. */
export function toggleProfessionalPlan(professional: Pick<SchedulingProfessional, 'healthPlanIds'>, planIds: readonly string[], planId: string, enabled: boolean): string[] | null {
    const current = planIds.filter((id) => attendsPlan(professional, id));
    const next = enabled ? [...new Set([...current, planId])] : current.filter((id) => id !== planId);
    return next.length === planIds.length ? null : next;
}
/** Where a session happens, as the agenda's hours see it: the clinic, online, or the professional's own office. */
export const SESSION_PLACES = ['clinic', 'online', 'office'] as const;
export type SessionPlace = typeof SESSION_PLACES[number];
export const SESSION_PLACE_LABELS: Readonly<Record<SessionPlace, string>> = Object.freeze({ clinic: 'Clínica', online: 'Online', office: 'Consultório do profissional' });
/** Online wins; in person is the clinic unless the office was chosen (empty = clinic). */
export const sessionPlaceOf = (modality: string | null | undefined, place: string | null | undefined): SessionPlace =>
    modality === 'online' ? 'online' : place === 'professional_office' ? 'office' : 'clinic';
/** The stored fields of an appointment for a place. */
export const sessionPlaceFields = (value: SessionPlace): { modality: AppointmentModality; place: AppointmentPlace | null } =>
    value === 'online' ? { modality: 'online', place: null } : { modality: 'in_person', place: value === 'office' ? 'professional_office' : 'clinic' };
/** Own weekly hours of a professional online and at their office; null online = does not attend online, null office = follows the clinic's. */
export interface PlaceHours { online: TimeInterval[][] | null; office: TimeInterval[][] | null }
/** The clinic's grid for the professional's office (online hours exist only per professional); null follows the clinic hours. */
export interface ClinicPlaceHours { office: TimeInterval[][] | null }
export const EMPTY_PLACE_HOURS: ClinicPlaceHours = { office: null };
const CLOSED_WEEK: TimeInterval[][] = [[], [], [], [], [], [], []];
/**
 * The hours a professional attends in a place. Clinic: their own, or the clinic's. Online: only their own
 * (none registered = does not attend online). Office: their own, else the clinic's office grid, else the clinic hours.
 */
export const professionalHours = (settings: Pick<SchedulingSettings, 'hours'> & { placeHours?: ClinicPlaceHours }, professional: Pick<SchedulingProfessional, 'hours'> & { placeHours?: PlaceHours }, place: SessionPlace = 'clinic'): TimeInterval[][] => {
    const clinic = professional.hours ?? settings.hours;
    if (place === 'clinic') return clinic;
    if (place === 'online') return professional.placeHours?.online ?? CLOSED_WEEK;
    return professional.placeHours?.office ?? settings.placeHours?.office ?? clinic;
};
export interface TimeInterval { start: string; end: string }

export interface SchedulingSettings {
    provider: SchedulingProviderId;
    timeZone: string;
    services: SchedulingServiceItem[];
    professionals: SchedulingProfessional[];
    /** Seven entries, Sunday first; each holds the open intervals of that weekday. */
    hours: TimeInterval[][];
    /** Hours of the clinic for the professional's office; null follows `hours`. */
    placeHours: ClinicPlaceHours;
    /** Notice for returns and reschedules; a new patient follows `newPatientNoticeHours`. */
    minNoticeHours: number;
    /** Notice for a patient with no session yet: the professional needs time to get ready. */
    newPatientNoticeHours: number;
    /** How many times a new patient sees at once, taken in turns from the qualified professionals. */
    offerSize: number;
    /** The turns only look at times within this many days after the first free time. */
    rotationWindowDays: number;
    horizonDays: number;
    /** The assistant may search and book on its own; otherwise it hands scheduling to the team. */
    agentCanBook: boolean;
    /** Reminder sent to the contact before the appointment. */
    reminder: ReminderSettings;
    /** Where the clinic attends (address, modality, hours, restricted or not). */
    units: ClinicUnit[];
    /** Rooms of the units; the agenda needs a free one for an in-person session at the clinic. */
    rooms: ClinicRoom[];
    /** Units the assistant never offers to the general public: always the restricted ones of `units`. */
    restrictedUnits: RestrictedUnit[];
    /** Reasons a professional picks when closing a period of the agenda (editable in Configurações → Agenda). */
    blockReasons: string[];
    /** Health plans (convênios) the clinic accepts; each service says which cover it and the value. */
    healthPlans: HealthPlan[];
    /** "Mudou para online": alert when a patient who comes in person has this many sessions in a row online. */
    onlineSwitch: OnlineSwitchSettings;
}

/**
 * Alert for a patient who comes in person and switched to online for
 * `sessions` sessions in a row (0 turns it off), so the clinic asks why.
 * `reasons` is the list the team picks from when recording the answer.
 */
export interface OnlineSwitchSettings { sessions: number; reasons: string[] }
export const ONLINE_SWITCH_LIMITS = Object.freeze({ minSessions: 2, maxSessions: 8, reasons: 20, reason: 60 });
export const DEFAULT_ONLINE_SWITCH_REASONS: readonly string[] = Object.freeze([
    'Viagem', 'Doença ou recuperação', 'Lesão ou dificuldade para se locomover', 'Trabalho ou horário',
    'Distância ou transporte', 'Clima ou trânsito', 'Prefere online agora', 'Outro',
]);
export function sanitizeOnlineSwitch(input: unknown): OnlineSwitchSettings {
    const raw = record(input);
    const value = Number(raw.sessions);
    const sessions = raw.sessions === undefined ? 2
        : value === 0 ? 0
        : Number.isInteger(value) ? Math.max(ONLINE_SWITCH_LIMITS.minSessions, Math.min(ONLINE_SWITCH_LIMITS.maxSessions, value)) : 2;
    const reasons: string[] = [];
    const seen = new Set<string>();
    for (const item of Array.isArray(raw.reasons) ? raw.reasons : DEFAULT_ONLINE_SWITCH_REASONS) {
        if (typeof item !== 'string') continue;
        const label = item.replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, ONLINE_SWITCH_LIMITS.reason);
        const key = label.toLocaleLowerCase('pt-BR');
        if (!label || seen.has(key) || reasons.length >= ONLINE_SWITCH_LIMITS.reasons) continue;
        seen.add(key);
        reasons.push(label);
    }
    return { sessions, reasons: reasons.length ? reasons : [...DEFAULT_ONLINE_SWITCH_REASONS] };
}

export const REMINDER_HOURS = [2, 12, 24, 48] as const;
/** Hour of the daily Vercel run in São Paulo (12:00 UTC); the default send hour. */
export const REMINDER_DEFAULT_HOUR = 9;
export const REMINDER_SEND_HOURS = [7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20] as const;
export interface ReminderSettings {
    enabled: boolean;
    hoursBefore: number;
    /**
     * Local hour the reminders go out. The free Vercel plan calls the job
     * once a day (9h in São Paulo); other hours need a scheduler calling it
     * every hour. Each appointment is reminded once, whatever the calls.
     */
    sendHour: number;
    /**
     * Approved WhatsApp message template used when the contact's 24-hour
     * window is closed. Its body takes three values: service, professional
     * and date/time, in that order.
     */
    templateName: string | null;
    templateLanguage: string;
    /** Template for online appointments, with the video link as a fourth value. */
    onlineTemplateName?: string | null;
    /** Approved template that offers a freed time: two values (day, time) and one quick-reply button. */
    offerTemplateName?: string | null;
}

/** Reasons offered for closing a period of the agenda when nothing was saved. */
export const DEFAULT_BLOCK_REASONS: readonly string[] = Object.freeze([
    'Motivo pessoal', 'Férias', 'Saúde', 'Curso ou evento', 'Feriado', 'Outro',
]);
export const BLOCK_REASON_LIMITS = Object.freeze({ reasons: 20, reason: 60 });

/** The reasons list for closing a period: trimmed, unique, at most 20; the defaults when never saved. */
export function sanitizeBlockReasons(input: unknown): string[] {
    if (!Array.isArray(input)) return [...DEFAULT_BLOCK_REASONS];
    const seen = new Set<string>();
    const result: string[] = [];
    for (const value of input) {
        if (typeof value !== 'string') continue;
        const reason = value.replace(/[\u0000-\u001f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, BLOCK_REASON_LIMITS.reason);
        const key = reason.toLocaleLowerCase('pt-BR');
        if (!reason || seen.has(key) || result.length >= BLOCK_REASON_LIMITS.reasons) continue;
        seen.add(key);
        result.push(reason);
    }
    return result;
}

const WORKDAY: TimeInterval[] = [{ start: '08:00', end: '12:00' }, { start: '13:00', end: '18:00' }];
export const DEFAULT_SCHEDULING_SETTINGS: SchedulingSettings = Object.freeze({
    provider: 'none',
    timeZone: 'America/Sao_Paulo',
    services: [],
    professionals: [],
    hours: [[], WORKDAY, WORKDAY, WORKDAY, WORKDAY, WORKDAY, []],
    placeHours: EMPTY_PLACE_HOURS,
    minNoticeHours: 2,
    newPatientNoticeHours: 48,
    offerSize: 6,
    rotationWindowDays: 7,
    horizonDays: 14,
    agentCanBook: false,
    reminder: { enabled: false, hoursBefore: 24, sendHour: REMINDER_DEFAULT_HOUR, templateName: null, templateLanguage: 'pt_BR' },
    units: [],
    rooms: [],
    restrictedUnits: [],
    blockReasons: [...DEFAULT_BLOCK_REASONS],
    healthPlans: [],
    onlineSwitch: { sessions: 2, reasons: [...DEFAULT_ONLINE_SWITCH_REASONS] },
}) as SchedulingSettings;

const ID = /^[A-Za-z0-9_-]{1,40}$/;
const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;
const record = (value: unknown): Record<string, unknown> =>
    value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const name = (value: unknown) => typeof value === 'string' ? value.replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, SCHEDULING_LIMITS.name) : '';
const int = (value: unknown, min: number, max: number, fallback: number) => {
    const number = typeof value === 'number' ? value : Number(value);
    return Number.isInteger(number) && number >= min && number <= max ? number : fallback;
};
const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));

export function isValidTimeZone(value: unknown): value is string {
    if (typeof value !== 'string' || !value || value.length > 64) return false;
    try { new Intl.DateTimeFormat('en-US', { timeZone: value }); return true; } catch { return false; }
}

/** Keeps only valid, non-overlapping intervals, in order. */
function sanitizePlaceHours(value: unknown): PlaceHours {
    const raw = record(value);
    const week = (item: unknown) => Array.isArray(item) && item.length === 7 ? item.map(cleanIntervals) : null;
    return { online: week(raw.online), office: week(raw.office) };
}

function cleanIntervals(value: unknown): TimeInterval[] {
    const list = (Array.isArray(value) ? value : [])
        .map((item) => record(item))
        .filter((item) => typeof item.start === 'string' && typeof item.end === 'string' && TIME.test(item.start) && TIME.test(item.end))
        .map((item) => ({ start: item.start as string, end: item.end as string }))
        .filter((item) => minutes(item.end) > minutes(item.start))
        .sort((a, b) => minutes(a.start) - minutes(b.start));
    const out: TimeInterval[] = [];
    for (const item of list) {
        const last = out[out.length - 1];
        if (last && minutes(item.start) < minutes(last.end)) continue;
        if (out.length < SCHEDULING_LIMITS.intervalsPerDay) out.push(item);
    }
    return out;
}

function sanitizeReminder(input: unknown): ReminderSettings {
    const raw = record(input);
    const template = typeof raw.templateName === 'string' ? raw.templateName.trim().toLowerCase() : '';
    const online = typeof raw.onlineTemplateName === 'string' ? raw.onlineTemplateName.trim().toLowerCase() : '';
    const offer = typeof raw.offerTemplateName === 'string' ? raw.offerTemplateName.trim().toLowerCase() : '';
    const language = typeof raw.templateLanguage === 'string' ? raw.templateLanguage.trim() : '';
    return {
        enabled: raw.enabled === true,
        hoursBefore: REMINDER_HOURS.includes(raw.hoursBefore as typeof REMINDER_HOURS[number]) ? raw.hoursBefore as number : 24,
        sendHour: REMINDER_SEND_HOURS.includes(raw.sendHour as typeof REMINDER_SEND_HOURS[number]) ? raw.sendHour as number : REMINDER_DEFAULT_HOUR,
        templateName: /^[a-z0-9_]{1,512}$/.test(template) ? template : null,
        ...(/^[a-z0-9_]{1,512}$/.test(online) ? { onlineTemplateName: online } : {}),
        ...(/^[a-z0-9_]{1,512}$/.test(offer) ? { offerTemplateName: offer } : {}),
        templateLanguage: /^[a-z]{2,3}(_[A-Z]{2})?$/.test(language) ? language : 'pt_BR',
    };
}

export function sanitizeSchedulingSettings(input: unknown): SchedulingSettings {
    const raw = record(input);
    const provider = SCHEDULING_PROVIDERS.includes(raw.provider as SchedulingProviderId) ? raw.provider as SchedulingProviderId : DEFAULT_SCHEDULING_SETTINGS.provider;
    const healthPlans = sanitizeHealthPlans(raw.healthPlans);
    const planIds = new Set(healthPlans.map((plan) => plan.id));
    const seen = new Set<string>();
    const services: SchedulingServiceItem[] = [];
    for (const item of Array.isArray(raw.services) ? raw.services : []) {
        const row = record(item);
        const id = typeof row.id === 'string' && ID.test(row.id) ? row.id : '';
        const label = name(row.name);
        if (!id || !label || seen.has(id) || services.length >= SCHEDULING_LIMITS.services) continue;
        seen.add(id);
        const details = typeof row.details === 'string' ? row.details.replace(/\u0000/g, '').replace(/\s+/g, ' ').trim().slice(0, SERVICE_DETAILS_MAX) : '';
        const format: ServiceFormat = row.format === 'group' ? 'group' : 'individual';
        const price = row.price === null || row.price === undefined || row.price === '' ? null : Number(row.price);
        services.push({
            id, name: label, durationMinutes: int(row.durationMinutes, SCHEDULING_LIMITS.minDuration, SCHEDULING_LIMITS.maxDuration, 50), details,
            format,
            capacity: format === 'group' && row.capacity !== null && row.capacity !== undefined && row.capacity !== '' ? int(row.capacity, 1, SERVICE_LIMITS.capacity, 1) : null,
            staffPerSession: format === 'group' ? int(row.staffPerSession, 1, SERVICE_LIMITS.staff, 2) : 1,
            price: price !== null && Number.isFinite(price) && price >= 0 && price <= SERVICE_LIMITS.price ? Math.round(price * 100) / 100 : null,
            pricePeriod: row.pricePeriod === 'month' ? 'month' : 'session',
            requiresServiceId: typeof row.requiresServiceId === 'string' && ID.test(row.requiresServiceId) && row.requiresServiceId !== id ? row.requiresServiceId : null,
            sessionHours: format === 'group' && Array.isArray(row.sessionHours) && row.sessionHours.length === 7 ? row.sessionHours.map(cleanIntervals) : null,
            planPrices: sanitizePlanPrices(row.planPrices, planIds),
        });
    }
    // A required service must exist.
    for (const service of services) if (service.requiresServiceId && !services.some((item) => item.id === service.requiresServiceId)) service.requiresServiceId = null;
    const serviceIds = new Set(services.map((service) => service.id));
    const professionals: SchedulingProfessional[] = [];
    for (const item of Array.isArray(raw.professionals) ? raw.professionals : []) {
        const row = record(item);
        const id = typeof row.id === 'string' && ID.test(row.id) ? row.id : '';
        const label = name(row.name);
        if (!id || !label || seen.has(id) || professionals.length >= SCHEDULING_LIMITS.professionals) continue;
        seen.add(id);
        const offered = [...new Set((Array.isArray(row.serviceIds) ? row.serviceIds : []).filter((value): value is string => typeof value === 'string' && serviceIds.has(value)))];
        const units = [...new Set((Array.isArray(row.units) ? row.units : [])
            .map((value) => typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, SCHEDULING_LIMITS.name) : '').filter(Boolean))].slice(0, 10);
        const age = (value: unknown) => value === null || value === undefined || value === '' ? null : int(value, 0, PROFESSIONAL_MAX_AGE, -1);
        let ageMin = age(row.ageMin);
        let ageMax = age(row.ageMax);
        if (ageMin === -1) ageMin = null;
        if (ageMax === -1) ageMax = null;
        if (ageMin !== null && ageMax !== null && ageMin > ageMax) [ageMin, ageMax] = [ageMax, ageMin];
        const phone = typeof row.phone === 'string' ? row.phone.replace(/[^\d+()\s-]/g, '').replace(/\s+/g, ' ').trim().slice(0, 25) : '';
        const code = Number(row.clinicaTotalId);
        const clinicaTotalId = Number.isInteger(code) && code > 0 && code < 2 ** 31 && !professionals.some((other) => other.clinicaTotalId === code) ? code : null;
        let preferredAgeMin = age(row.preferredAgeMin);
        let preferredAgeMax = age(row.preferredAgeMax);
        if (preferredAgeMin === -1) preferredAgeMin = null;
        if (preferredAgeMax === -1) preferredAgeMax = null;
        if (preferredAgeMin !== null && preferredAgeMax !== null && preferredAgeMin > preferredAgeMax) [preferredAgeMin, preferredAgeMax] = [preferredAgeMax, preferredAgeMin];
        let onlineMinAge = age(row.onlineMinAge);
        if (onlineMinAge === -1) onlineMinAge = null;
        const profession = typeof row.profession === 'string' ? row.profession.replace(/\s+/g, ' ').trim().slice(0, SCHEDULING_LIMITS.name) : '';
        const notes = typeof row.notes === 'string' ? row.notes.replace(/\r\n?/g, '\n').trim().slice(0, PROFESSIONAL_NOTES_MAX) : '';
        professionals.push({
            id, name: label, serviceIds: offered, phone, units, ageMin, ageMax, clinicaTotalId,
            profession, acceptsNewPatients: row.acceptsNewPatients !== false, attendsInPerson: row.attendsInPerson !== false, onlineMinAge, preferredAgeMin, preferredAgeMax, notes,
            videoUrl: cleanVideoUrl(row.videoUrl),
            hours: Array.isArray(row.hours) && row.hours.length === 7 ? row.hours.map(cleanIntervals) : null,
            healthPlanIds: professionalPlans(row.healthPlanIds, healthPlans.map((plan) => plan.id)),
            placeHours: sanitizePlaceHours(row.placeHours),
            preferredRoomIds: [...new Set((Array.isArray(row.preferredRoomIds) ? row.preferredRoomIds : []).filter((value): value is string => typeof value === 'string' && ID.test(value)))].slice(0, 10),
        });
    }
    const hoursInput = Array.isArray(raw.hours) && raw.hours.length === 7 ? raw.hours : DEFAULT_SCHEDULING_SETTINGS.hours;
    const units = Array.isArray(raw.units)
        ? sanitizeClinicUnits(raw.units)
        : legacyClinicUnits(sanitizeRestrictedUnits(raw.restrictedUnits), professionals);
    const rooms = sanitizeClinicRooms(raw.rooms, units, serviceIds);
    const roomIds = new Set(rooms.map((room) => room.id));
    for (const professional of professionals) professional.preferredRoomIds = professional.preferredRoomIds.filter((id) => roomIds.has(id));
    return {
        provider,
        timeZone: isValidTimeZone(raw.timeZone) ? raw.timeZone : DEFAULT_SCHEDULING_SETTINGS.timeZone,
        services,
        professionals,
        hours: hoursInput.map(cleanIntervals),
        placeHours: { office: sanitizePlaceHours(raw.placeHours).office },
        minNoticeHours: int(raw.minNoticeHours, 0, SCHEDULING_LIMITS.maxNoticeHours, DEFAULT_SCHEDULING_SETTINGS.minNoticeHours),
        newPatientNoticeHours: int(raw.newPatientNoticeHours, 0, SCHEDULING_LIMITS.maxNoticeHours, DEFAULT_SCHEDULING_SETTINGS.newPatientNoticeHours),
        offerSize: int(raw.offerSize, 1, SCHEDULING_LIMITS.agentSlots, DEFAULT_SCHEDULING_SETTINGS.offerSize),
        rotationWindowDays: int(raw.rotationWindowDays, 1, SCHEDULING_LIMITS.maxRotationDays, DEFAULT_SCHEDULING_SETTINGS.rotationWindowDays),
        horizonDays: int(raw.horizonDays, 1, SCHEDULING_LIMITS.maxHorizonDays, DEFAULT_SCHEDULING_SETTINGS.horizonDays),
        agentCanBook: raw.agentCanBook === true,
        reminder: sanitizeReminder(raw.reminder),
        units,
        rooms,
        restrictedUnits: units.filter((unit) => unit.restricted).map((unit) => ({ name: unit.name, rule: unit.rule })),
        blockReasons: sanitizeBlockReasons(raw.blockReasons),
        healthPlans: healthPlans.map(withExistingWaitingServices(seen)),
        onlineSwitch: sanitizeOnlineSwitch(raw.onlineSwitch),
    };
}

const priceValue = (value: unknown): number | null => {
    if (value === null || value === undefined || value === '') return null;
    const number = Number(value);
    return Number.isFinite(number) && number >= 0 && number <= SERVICE_LIMITS.price ? Math.round(number * 100) / 100 : null;
};

/** Named, unique (ignoring case and accents) and bounded; the id stays when the name changes. */
export function sanitizeHealthPlans(value: unknown): HealthPlan[] {
    const plans: HealthPlan[] = [];
    const ids = new Set<string>();
    const names = new Set<string>();
    for (const item of Array.isArray(value) ? value : []) {
        const row = record(item);
        const id = typeof row.id === 'string' && ID.test(row.id) ? row.id : '';
        const label = name(row.name);
        const folded = label.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
        if (!id || !label || ids.has(id) || names.has(folded) || plans.length >= HEALTH_PLAN_LIMITS.plans) continue;
        ids.add(id);
        names.add(folded);
        plans.push({
            id, name: label, ...(row.coveragePending === true ? { coveragePending: true } : {}), copayInPix: row.copayInPix === true,
            ...(row.requiresCard === true ? { requiresCard: true } : {}),
            ...(row.requiresPassword === true ? { requiresPassword: true } : {}),
            ...(row.requiresToken === true ? { requiresToken: true } : {}),
            ...(row.requiresReferral === true ? { requiresReferral: true } : {}),
            ...(typeof row.monthlySessionLimit === 'number' && Number.isInteger(row.monthlySessionLimit) && row.monthlySessionLimit >= 1 && row.monthlySessionLimit <= HEALTH_PLAN_LIMITS.monthlySessions
                ? { monthlySessionLimit: row.monthlySessionLimit } : {}),
            ...(typeof row.paymentDeadlineDays === 'number' && Number.isInteger(row.paymentDeadlineDays) && row.paymentDeadlineDays >= 1 && row.paymentDeadlineDays <= HEALTH_PLAN_LIMITS.paymentDays
                ? { paymentDeadlineDays: row.paymentDeadlineDays } : {}),
            ...waitingPeriodsOf(row.waitingPeriods),
        });
    }
    return plans;
}

/** A waiting period of a removed service is dropped. */
function withExistingWaitingServices(serviceIds: ReadonlySet<string>) {
    return (plan: HealthPlan): HealthPlan => {
        if (!plan.waitingPeriods) return plan;
        const { waitingPeriods, ...rest } = plan;
        const kept = waitingPeriods.filter((period) => serviceIds.has(period.serviceId));
        return kept.length ? { ...rest, waitingPeriods: kept } : rest;
    };
}

function waitingPeriodsOf(value: unknown): { waitingPeriods?: HealthPlanWaitingPeriod[] } {
    const periods: HealthPlanWaitingPeriod[] = [];
    const seen = new Set<string>();
    for (const item of Array.isArray(value) ? value : []) {
        const row = record(item);
        const serviceId = typeof row.serviceId === 'string' && ID.test(row.serviceId) ? row.serviceId : '';
        const days = row.days;
        if (!serviceId || seen.has(serviceId) || typeof days !== 'number' || !Number.isInteger(days) || days < 1 || days > HEALTH_PLAN_LIMITS.waitingDays
            || periods.length >= HEALTH_PLAN_LIMITS.waitingPeriods) continue;
        seen.add(serviceId);
        periods.push({ serviceId, days });
    }
    return periods.length ? { waitingPeriods: periods } : {};
}

/** Null means all current and future plans; an explicit list stays restricted. */
function professionalPlans(value: unknown, planIds: readonly string[]): string[] | null {
    if (!Array.isArray(value)) return null;
    return planIds.filter((id) => value.includes(id));
}

function sanitizePlanPrices(value: unknown, planIds: ReadonlySet<string>): ServicePlanPrice[] {
    const out: ServicePlanPrice[] = [];
    for (const item of Array.isArray(value) ? value : []) {
        const row = record(item);
        const planId = typeof row.planId === 'string' ? row.planId : '';
        if (!planIds.has(planId) || out.some((entry) => entry.planId === planId)) continue;
        // `price` was the previous service/plan amount. Preserve it as the plan's
        // per-session payment amount; a copay switch can charge this same value to the patient.
        const planSessionValue = Object.prototype.hasOwnProperty.call(row, 'clinicSessionPrice')
            ? row.clinicSessionPrice
            : Object.prototype.hasOwnProperty.call(row, 'price') ? row.price : row.copayPerSession;
        out.push({ planId, clinicSessionPrice: priceValue(planSessionValue) });
    }
    return out;
}

const oneLine = (value: unknown, max: number) => typeof value === 'string' ? value.replace(/\u0000/g, '').replace(/\s+/g, ' ').trim().slice(0, max) : '';

/** The rooms of the clinic: each in a listed unit, unique by name within its unit, bounded. */
export function sanitizeClinicRooms(input: unknown, units: readonly ClinicUnit[], serviceIds: ReadonlySet<string>): ClinicRoom[] {
    const seenIds = new Set<string>();
    const seenNames = new Set<string>();
    const list: ClinicRoom[] = [];
    for (const item of Array.isArray(input) ? input : []) {
        const row = record(item);
        const id = typeof row.id === 'string' && ID.test(row.id) ? row.id : '';
        const roomName = oneLine(row.name, CLINIC_ROOM_LIMITS.name);
        const unit = units.find((candidate) => typeof row.unit === 'string' && candidate.name.toLowerCase() === row.unit.trim().toLowerCase());
        if (!id || !roomName || !unit || seenIds.has(id) || list.length >= CLINIC_ROOM_LIMITS.rooms) continue;
        const nameKey = `${unit.name.toLowerCase()}|${roomName.toLowerCase()}`;
        if (seenNames.has(nameKey)) continue;
        seenIds.add(id); seenNames.add(nameKey);
        const offered = [...new Set((Array.isArray(row.serviceIds) ? row.serviceIds : []).filter((value): value is string => typeof value === 'string' && serviceIds.has(value)))];
        list.push({ id, name: roomName, unit: unit.name, serviceIds: offered, active: row.active !== false });
    }
    return list;
}

/** Does this session take a room? Online and the professional's own office do not; everything else (including "not said") does. */
export const needsRoom = (modality: string | null | undefined, place: string | null | undefined): boolean => modality !== 'online' && place !== 'professional_office';

/**
 * The rooms a professional's session may use. `constrained` is true when any room is registered in the
 * units where they attend (or in the patient's unit): from then on the agenda needs a free one.
 * Preferred rooms come first.
 */
export function roomPlan(settings: { rooms: readonly ClinicRoom[]; units: readonly { name: string }[] }, professional: Pick<SchedulingProfessional, 'units' | 'preferredRoomIds'>, serviceId: string, unitHint: string | null = null): { constrained: boolean; rooms: ClinicRoom[] } {
    const attends = professional.units.length ? professional.units : settings.units.map((unit) => unit.name);
    const names = (unitHint && attends.some((unit) => unit.toLowerCase() === unitHint.toLowerCase()) ? [unitHint] : attends).map((unit) => unit.toLowerCase());
    const inUnits = settings.rooms.filter((room) => names.includes(room.unit.toLowerCase()));
    const rooms = inUnits.filter((room) => room.active && (!room.serviceIds.length || room.serviceIds.includes(serviceId)))
        .sort((a, b) => Number(professional.preferredRoomIds.includes(b.id)) - Number(professional.preferredRoomIds.includes(a.id)));
    return { constrained: inUnits.length > 0, rooms };
}

/** The first room free for the whole time, or null. */
export function pickRoom(rooms: readonly ClinicRoom[], busy: readonly RoomBusy[], start: number, end: number): ClinicRoom | null {
    return rooms.find((room) => !busy.some((item) => item.roomId === room.id && Date.parse(item.start) < end && Date.parse(item.end) > start)) ?? null;
}

/** The clinic's units, unique by name (case ignored), bounded. */
export function sanitizeClinicUnits(input: unknown): ClinicUnit[] {
    const seen = new Set<string>();
    const list: ClinicUnit[] = [];
    for (const item of Array.isArray(input) ? input : []) {
        const row = record(item);
        const unitName = oneLine(row.name, SCHEDULING_LIMITS.name);
        if (!unitName || seen.has(unitName.toLowerCase()) || list.length >= CLINIC_UNIT_LIMITS.units) continue;
        seen.add(unitName.toLowerCase());
        const restricted = row.restricted === true;
        list.push({
            name: unitName,
            address: oneLine(row.address, CLINIC_UNIT_LIMITS.address),
            modality: CLINIC_UNIT_MODALITIES.includes(row.modality as ClinicUnitModality) ? row.modality as ClinicUnitModality : 'in_person',
            hours: oneLine(row.hours, CLINIC_UNIT_LIMITS.hours),
            restricted,
            rule: restricted ? oneLine(row.rule, CLINIC_UNIT_LIMITS.rule) : '',
        });
    }
    return list;
}

/** Settings saved before the list of units existed: the restricted units and the names marked on professionals. */
function legacyClinicUnits(restricted: RestrictedUnit[], professionals: SchedulingProfessional[]): ClinicUnit[] {
    const names = [...restricted.map((item) => item.name), ...professionals.flatMap((item) => item.units)];
    return sanitizeClinicUnits(names.map((unitName) => {
        const rule = restricted.find((item) => item.name.toLowerCase() === unitName.toLowerCase());
        return { name: unitName, restricted: Boolean(rule), rule: rule?.rule ?? '' };
    }));
}

function sanitizeRestrictedUnits(input: unknown): RestrictedUnit[] {
    const seen = new Set<string>();
    const list: RestrictedUnit[] = [];
    for (const item of Array.isArray(input) ? input : []) {
        const row = (item && typeof item === 'object' ? item : {}) as Record<string, unknown>;
        const name = typeof row.name === 'string' ? row.name.replace(/\s+/g, ' ').trim().slice(0, SCHEDULING_LIMITS.name) : '';
        const rule = typeof row.rule === 'string' ? row.rule.replace(/\s+/g, ' ').trim().slice(0, 300) : '';
        if (!name || seen.has(name.toLowerCase()) || list.length >= 10) continue;
        seen.add(name.toLowerCase());
        list.push({ name, rule });
    }
    return list;
}

/** Problems that keep the agenda from offering any slot; empty when it is usable. */
export function schedulingIssues(settings: SchedulingSettings): string[] {
    if (settings.provider === 'none') return [];
    const issues: string[] = [];
    if (!settings.services.length) issues.push('Cadastre pelo menos um serviço.');
    if (!settings.professionals.some((professional) => professional.serviceIds.length)) issues.push('Ligue pelo menos um profissional a um serviço.');
    if (!settings.hours.some((day) => day.length) && !settings.professionals.some((item) => item.hours?.some((day) => day.length))) issues.push('Defina os horários de pelo menos um dia.');
    return issues;
}

// ── Time zones ──────────────────────────────────────────────────────────────

/** Wall-clock parts of an instant in a time zone. */
export function zonedParts(at: number, timeZone: string) {
    const parts = new Intl.DateTimeFormat('en-US', {
        timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
    }).formatToParts(new Date(at));
    const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
    return { year: get('year'), month: get('month'), day: get('day'), hour: get('hour'), minute: get('minute'), second: get('second') };
}

function offsetAt(at: number, timeZone: string) {
    const p = zonedParts(at, timeZone);
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - Math.floor(at / 1000) * 1000;
}

/** The instant of a wall-clock time in a time zone (second pass covers daylight-saving changes). */
export function zonedTimeToUtc(year: number, month: number, day: number, hour: number, minute: number, timeZone: string): number {
    const guess = Date.UTC(year, month - 1, day, hour, minute);
    const first = guess - offsetAt(guess, timeZone);
    return guess - offsetAt(first, timeZone);
}

/**
 * Reminders run once a day (the hosting plan allows a daily job), so the
 * lead time is counted in days: 24 hours means "the day before" (every
 * appointment of tomorrow, in the clinic's time zone), 48 hours means two
 * days before; 2 or 12 hours fall back to the morning of the day itself.
 * Returns the instant up to which appointments are due for a reminder.
 */
export function reminderCutoff(settings: Pick<SchedulingSettings, 'timeZone' | 'reminder'>, now: number): number {
    const days = settings.reminder.hoursBefore >= 24 ? Math.round(settings.reminder.hoursBefore / 24) : 0;
    const today = zonedParts(now, settings.timeZone);
    const target = new Date(Date.UTC(today.year, today.month - 1, today.day + days + 1));
    return zonedTimeToUtc(target.getUTCFullYear(), target.getUTCMonth() + 1, target.getUTCDate(), 0, 0, settings.timeZone);
}

/**
 * Whether a scheduler call at `now` sends the organization's reminders: from
 * the chosen hour on, in its time zone. Later calls the same day find the
 * reminders already sent (one per appointment), so the hour only says when
 * they start.
 */
export function reminderDue(settings: Pick<SchedulingSettings, 'timeZone' | 'reminder'>, now: number): boolean {
    return zonedParts(now, settings.timeZone).hour >= settings.reminder.sendHour;
}

/** How the daily run reads the reminder lead time, in the team's words. */
export function reminderTimingLabel(hoursBefore: number): string {
    if (hoursBefore >= 48) return 'Dois dias antes';
    if (hoursBefore >= 24) return 'Na véspera';
    return 'No próprio dia, de manhã';
}

// ── Slots ───────────────────────────────────────────────────────────────────

export interface Slot {
    /** Stable reference of the slot: professional and start instant. */
    ref: string;
    start: string;
    end: string;
    serviceId: string;
    serviceName: string;
    professionalId: string;
    professionalName: string;
    /**
     * `single_date`: the professional has a weekly patient at this time who
     * cancelled only this date, so the hole is free just once (good for a
     * triage). `every_week`: no weekly patient holds this time, so it can
     * become a new fixed weekly time.
     */
    kind: SlotKind;
    /** The professional is free but every room of their units is taken: only online or the professional's own office. */
    roomFull?: boolean;
}

export type SlotKind = 'single_date' | 'every_week';
export const SLOT_KIND_LABELS: Readonly<Record<SlotKind, string>> = Object.freeze({
    single_date: 'Vaga só nesta data',
    every_week: 'Livre toda semana',
});
export const SLOT_KIND_HELP: Readonly<Record<SlotKind, string>> = Object.freeze({
    single_date: 'Um paciente fixo desmarcou só esta data. Boa para triagem ou consulta avulsa.',
    every_week: 'Nenhum paciente fixo neste horário. Pode virar horário fixo de um paciente novo.',
});

export interface BusyPeriod { professionalId: string; start: string; end: string }

/**
 * A patient's fixed weekly time with a professional ("toda terça às 16h").
 * Its dates are booked ahead as ordinary appointments; cancelling one date
 * leaves a one-off hole, ending the series frees the time every week.
 */
export interface WeeklySeries {
    id: string;
    professionalId: string;
    /** 0 = Sunday. */
    weekday: number;
    /** Local start, HH:MM. */
    startTime: string;
    durationMinutes: number;
    /** First and last local dates (YYYY-MM-DD); `endsOn` null while it goes on. */
    startsOn: string;
    endsOn: string | null;
}

/** Weeks of a weekly series booked ahead of today. */
export const WEEKLY_SERIES_WEEKS_AHEAD = 8;

/** Whether an active series of the professional covers this local slot (same weekday, overlapping time, inside its dates). */
export function seriesCovers(series: WeeklySeries[], slot: { professionalId: string; start: number; end: number }, timeZone: string): boolean {
    const local = zonedParts(slot.start, timeZone);
    const localDate = `${local.year}-${String(local.month).padStart(2, '0')}-${String(local.day).padStart(2, '0')}`;
    const weekday = new Date(Date.UTC(local.year, local.month - 1, local.day)).getUTCDay();
    const startMinute = local.hour * 60 + local.minute;
    const endMinute = startMinute + Math.round((slot.end - slot.start) / 60_000);
    return series.some((item) => {
        if (item.professionalId !== slot.professionalId || item.weekday !== weekday) return false;
        if (localDate < item.startsOn || (item.endsOn && localDate > item.endsOn)) return false;
        const from = minutes(item.startTime);
        return from < endMinute && from + item.durationMinutes > startMinute;
    });
}

/**
 * Start times (HH:MM) of weekly series of the professional that fall inside a
 * free window: those are one-off holes (the fixed patient cancelled that
 * date); the rest of the window is free every week.
 */
export function seriesHolesIn(series: WeeklySeries[], window: { professionalId: string; start: number; end: number }, timeZone: string): string[] {
    const local = zonedParts(window.start, timeZone);
    const localDate = `${local.year}-${String(local.month).padStart(2, '0')}-${String(local.day).padStart(2, '0')}`;
    const weekday = new Date(Date.UTC(local.year, local.month - 1, local.day)).getUTCDay();
    const from = local.hour * 60 + local.minute;
    const to = from + Math.round((window.end - window.start) / 60_000);
    return series
        .filter((item) => item.professionalId === window.professionalId && item.weekday === weekday
            && localDate >= item.startsOn && (!item.endsOn || localDate <= item.endsOn)
            && minutes(item.startTime) < to && minutes(item.startTime) + item.durationMinutes > from)
        .map((item) => item.startTime)
        .sort();
}

/** Local dates (YYYY-MM-DD) of a weekly series from `firstDate`, `weeks` long. */
export function weeklyDates(firstDate: string, weeks: number): string[] {
    const [year, month, day] = firstDate.split('-').map(Number);
    return Array.from({ length: Math.max(0, weeks) }, (_, index) => {
        const date = new Date(Date.UTC(year, month - 1, day + index * 7));
        return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-${String(date.getUTCDate()).padStart(2, '0')}`;
    });
}

/** Weekday and local start of an instant, as a weekly series keeps them. */
export function weeklyOf(iso: string, timeZone: string): Pick<WeeklySeries, 'weekday' | 'startTime'> {
    const local = zonedParts(Date.parse(iso), timeZone);
    return {
        weekday: new Date(Date.UTC(local.year, local.month - 1, local.day)).getUTCDay(),
        startTime: `${String(local.hour).padStart(2, '0')}:${String(local.minute).padStart(2, '0')}`,
    };
}

/** "Toda terça às 16:00". */
export function weeklyLabel(item: Pick<WeeklySeries, 'weekday' | 'startTime'>): string {
    const name = WEEKDAY_LABELS[item.weekday] ?? '';
    const prefix = item.weekday === 0 || item.weekday === 6 ? 'Todo' : 'Toda';
    return `${prefix} ${name.toLowerCase()} às ${item.startTime}`;
}

export const slotRef = (professionalId: string, startIso: string) => `${professionalId}@${startIso}`;

export function parseSlotRef(value: unknown): { professionalId: string; start: string } | null {
    if (typeof value !== 'string' || value.length > 80) return null;
    const at = value.lastIndexOf('@');
    if (at < 1) return null;
    const professionalId = value.slice(0, at);
    const start = value.slice(at + 1);
    if (!ID.test(professionalId) || !Number.isFinite(Date.parse(start)) || new Date(Date.parse(start)).toISOString() !== start) return null;
    return { professionalId, start };
}

/**
 * Free slots of a service from now on, inside the organization's hours,
 * notice and horizon, without overlapping busy periods of the professional.
 * Slots follow each other from the start of each open interval.
 */
export function availableSlots(settings: SchedulingSettings, query: {
    serviceId: string; professionalId?: string | null; busy?: BusyPeriod[]; now?: number; limit?: number;
    /** Active weekly series: a free slot inside one is a one-off hole. */
    series?: WeeklySeries[];
    /** Only slots of this kind. */
    kind?: SlotKind | null;
    /** Rooms taken by confirmed sessions; a slot where every room is taken is dropped, or marked `roomFull` with `includeRoomFull`. */
    roomBusy?: RoomBusy[];
    includeRoomFull?: boolean;
    /** Where the session happens; each place has its own hours. Default: the clinic. */
    place?: SessionPlace;
    /** A patient with no session yet: the longer `newPatientNoticeHours` applies. */
    newPatient?: boolean;
}): Slot[] {
    const service = settings.services.find((item) => item.id === query.serviceId);
    // A group (one session, many patients and professionals) is arranged by the team, not offered as a free slot.
    if (!service || service.format === 'group') return [];
    const place = query.place ?? 'clinic';
    const professionals = settings.professionals.filter((item) =>
        item.acceptsNewPatients !== false && item.serviceIds.includes(service.id) && (!query.professionalId || item.id === query.professionalId)
        && (place === 'online' || item.attendsInPerson !== false));
    if (!professionals.length) return [];
    const now = query.now ?? Date.now();
    const earliest = now + (query.newPatient ? settings.newPatientNoticeHours : settings.minNoticeHours) * 3_600_000;
    const duration = service.durationMinutes * 60_000;
    const limit = Math.min(query.limit ?? SCHEDULING_LIMITS.slots, 200);
    const busy = (query.busy || []).map((item) => ({ professionalId: item.professionalId, start: Date.parse(item.start), end: Date.parse(item.end) }));
    const today = zonedParts(now, settings.timeZone);
    const slots: Slot[] = [];
    for (let offset = 0; offset < settings.horizonDays && slots.length < limit; offset++) {
        const date = new Date(Date.UTC(today.year, today.month - 1, today.day + offset));
        const [year, month, day] = [date.getUTCFullYear(), date.getUTCMonth() + 1, date.getUTCDate()];
        const daySlots: Slot[] = [];
        for (const professional of professionals) {
            for (const interval of professionalHours(settings, professional, place)[date.getUTCDay()] || []) {
                const open = zonedTimeToUtc(year, month, day, Number(interval.start.slice(0, 2)), Number(interval.start.slice(3)), settings.timeZone);
                const close = zonedTimeToUtc(year, month, day, Number(interval.end.slice(0, 2)), Number(interval.end.slice(3)), settings.timeZone);
                for (let start = open; start + duration <= close; start += duration) {
                    if (start < earliest) continue;
                    const end = start + duration;
                    if (busy.some((item) => item.professionalId === professional.id && item.start < end && item.end > start)) continue;
                    const kind: SlotKind = seriesCovers(query.series || [], { professionalId: professional.id, start, end }, settings.timeZone) ? 'single_date' : 'every_week';
                    if (query.kind && query.kind !== kind) continue;
                    const plan = roomPlan(settings, professional, service.id);
                    const roomFull = place === 'clinic' && plan.constrained && !pickRoom(plan.rooms, query.roomBusy || [], start, end);
                    if (roomFull && !query.includeRoomFull) continue;
                    const startIso = new Date(start).toISOString();
                    daySlots.push({
                        ref: slotRef(professional.id, startIso), start: startIso, end: new Date(end).toISOString(),
                        serviceId: service.id, serviceName: service.name, professionalId: professional.id, professionalName: professional.name, kind, ...(roomFull ? { roomFull: true } : {}),
                    });
                }
            }
        }
        daySlots.sort((a, b) => a.start.localeCompare(b.start) || a.professionalName.localeCompare(b.professionalName, 'pt-BR'));
        slots.push(...daySlots.slice(0, limit - slots.length));
    }
    return slots;
}

/**
 * Professionals in the order of their turn: whoever received a new patient
 * the longest ago goes first; who never did goes before everyone.
 */
export function rotationOrder(professionalIds: string[], lastTurnAt: ReadonlyMap<string, string>): string[] {
    return professionalIds.map((id, index) => ({ id, index, at: lastTurnAt.get(id) ?? '' }))
        .sort((a, b) => a.at.localeCompare(b.at) || a.index - b.index).map((item) => item.id);
}

/**
 * The times a new patient is shown: one from each professional, in the order of
 * the turns, again and again until `size` are taken. Only times inside the
 * window after the first free time take part; if they are too few, the next
 * earliest ones complete the list. The result is in time order.
 */
export function rotationOffer(slots: Slot[], order: string[], options: { size: number; windowDays: number }): Slot[] {
    const sorted = [...slots].sort((a, b) => a.start.localeCompare(b.start) || a.professionalName.localeCompare(b.professionalName, 'pt-BR'));
    if (!sorted.length) return [];
    const size = Math.max(1, options.size);
    const limit = Date.parse(sorted[0].start) + options.windowDays * 86_400_000;
    const queues = new Map<string, Slot[]>();
    for (const slot of sorted) {
        if (Date.parse(slot.start) > limit) continue;
        const list = queues.get(slot.professionalId);
        if (list) list.push(slot); else queues.set(slot.professionalId, [slot]);
    }
    const picked: Slot[] = [];
    const ranked = [...order, ...Array.from(queues.keys()).filter((id) => !order.includes(id))];
    // Each round gives each professional their next earliest time.
    while (picked.length < size) {
        let took = false;
        for (const id of ranked) {
            const next = queues.get(id)?.shift();
            if (!next) continue;
            picked.push(next);
            took = true;
            if (picked.length >= size) break;
        }
        if (!took) break;
    }
    if (picked.length < size) {
        for (const slot of sorted) {
            if (picked.length >= size) break;
            if (!picked.includes(slot)) picked.push(slot);
        }
    }
    return picked.sort((a, b) => a.start.localeCompare(b.start) || a.professionalName.localeCompare(b.professionalName, 'pt-BR'));
}

/** "seg. 1 de dez. às 09:00" in the organization's time zone. */
export function formatSlotTime(iso: string, timeZone: string): string {
    const date = new Date(iso);
    const day = new Intl.DateTimeFormat('pt-BR', { timeZone, weekday: 'short', day: 'numeric', month: 'short' }).formatToParts(date);
    const get = (type: string) => day.find((part) => part.type === type)?.value || '';
    return `${get('weekday')} ${get('day')} de ${get('month')} às ${formatSlotHour(iso, timeZone)}`.replace(/\s+/g, ' ');
}

export function formatSlotDay(iso: string, timeZone: string): string {
    const text = new Intl.DateTimeFormat('pt-BR', { timeZone, weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(iso));
    return text.charAt(0).toUpperCase() + text.slice(1);
}

export function formatSlotHour(iso: string, timeZone: string): string {
    return new Intl.DateTimeFormat('pt-BR', { timeZone, hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
}

/** Slots grouped by local day, keeping order. */
export function groupSlotsByDay(slots: Slot[], timeZone: string): { day: string; slots: Slot[] }[] {
    const groups: { day: string; slots: Slot[] }[] = [];
    for (const slot of slots) {
        const day = formatSlotDay(slot.start, timeZone);
        const last = groups[groups.length - 1];
        if (last?.day === day) last.slots.push(slot);
        else groups.push({ day, slots: [slot] });
    }
    return groups;
}

// ── Assistant ───────────────────────────────────────────────────────────────

export const AGENT_SCHEDULING_TOOLS = {
    search: 'buscar_horarios',
    book: 'agendar_horario',
} as const;

/** Presencial (the clinic) or online; presencial when the assistant says nothing. */
export const AGENT_MODALITIES = ['presencial', 'online'] as const;
export const agentWantsOnline = (value: unknown): boolean => value === 'online';
/** Who may be offered online by the assistant: has online hours and an online minimum age set. */
export const attendsOnline = (settings: Pick<SchedulingSettings, 'hours'>, professional: Pick<SchedulingProfessional, 'hours' | 'onlineMinAge'> & { placeHours?: PlaceHours }): boolean =>
    professional.onlineMinAge !== null && professionalHours(settings, professional, 'online').some((day) => day.length > 0);

/** What the assistant learns about the agenda: services and professionals by id. */
export function schedulingAgentNote(settings: SchedulingSettings): string {
    const services = settings.services.map((service) => `- ${service.id}: ${service.name} (${serviceFacts(service, settings.services, settings.healthPlans ?? [])})`).join('\n');
    const professionals = settings.professionals.filter((item) => item.serviceIds.length)
        .map((item) => {
            const offered = item.serviceIds.map((id) => settings.services.find((service) => service.id === id)?.name).filter(Boolean).join(', ');
            // Only a professional who leaves some plan out says so; the rest attend every plan.
            const plans = Array.isArray(item.healthPlanIds) && settings.healthPlans?.length
                ? `; planos: ${settings.healthPlans.filter((plan) => item.healthPlanIds!.includes(plan.id)).map((plan) => plan.name).join(', ') || 'nenhum, só particular'}`
                : '';
            const online = attendsOnline(settings, item) ? ` · online a partir de ${item.onlineMinAge} anos` : '';
            return `- ${item.id}: ${item.name} (atende: ${offered}${plans})${online}`;
        }).join('\n');
    return [
        `Você pode consultar horários livres com ${AGENT_SCHEDULING_TOOLS.search} e marcar com ${AGENT_SCHEDULING_TOOLS.book}.`,
        'Ofereça no máximo três horários por mensagem. Antes de marcar, confirme com o contato o horário e o profissional escolhidos.',
        `Só diga que está agendado depois que ${AGENT_SCHEDULING_TOOLS.book} confirmar. Se a ferramenta falhar, avise o contato e passe para a equipe.`,
        'Pergunte ao contato se prefere presencial ou online (quando o profissional atende os dois) e use modalidade nas duas ferramentas: "presencial" (padrão) ou "online". Sem essa marca o profissional é só presencial. Online só para quem a lista marca com "online a partir de N anos": confirme a idade do paciente antes de oferecer.',
        'Remarcações, cancelamentos e casos fora destas opções: colete o pedido e passe para a equipe.',
        'Serviço em grupo não tem horário livre para marcar: explique como funciona e passe para a equipe. Serviço que pede outro antes: marque primeiro o que vem antes.',
        'Cada horário vem marcado como "vaga só nesta data" (um paciente fixo desmarcou só aquele dia; serve para triagem ou consulta avulsa) ou "livre toda semana" (pode virar horário fixo). Para triagem prefira as vagas só nesta data. Quem quer um horário fixo toda semana: ofereça um horário livre toda semana e diga que a equipe confirma o horário fixo.',
        `Serviços:\n${services}`,
        `Profissionais:\n${professionals}`,
    ].join('\n');
}

export function slotsForAgent(slots: Slot[], timeZone: string, online = false): string {
    if (!slots.length) return 'Nenhum horário livre encontrado nesse período.';
    return slots.slice(0, SCHEDULING_LIMITS.agentSlots)
        .map((slot) => `ref ${slot.ref}: ${formatSlotTime(slot.start, timeZone)}, ${slot.professionalName}, ${slot.serviceName}, ${SLOT_KIND_LABELS[slot.kind].toLowerCase()}${online ? ', online' : ''}`).join('\n');
}

// ── Appointments ────────────────────────────────────────────────────────────

export type AppointmentStatus = 'confirmed' | 'cancelled';

export interface AppointmentView {
    id: string;
    start: string;
    end: string;
    serviceName: string;
    professionalName: string;
    /** Professional id from the settings, when the record carries it. */
    professionalId?: string | null;
    status: AppointmentStatus;
    isSimulated: boolean;
    bookedBy: 'user' | 'agent';
    reminder: 'sent' | 'failed' | null;
    contactConfirmed: boolean;
    /** Marked by the team after the start time: the person came or missed. */
    attendance: AppointmentAttendance | null;
    /** Online or in person; null when not informed. */
    modality?: AppointmentModality | null;
    /** Unit where it happens (names from Agente de IA → Unidades); null when not informed. */
    unit?: string | null;
    /** Room used (id in `rooms` of the settings); null when none was needed or none registered. */
    roomId?: string | null;
    /** In person: the clinic or the professional's own office; null counts as the clinic. */
    place?: AppointmentPlace | null;
    /** The fixed weekly time this date belongs to, if any. */
    seriesId?: string | null;
    /** Read from the Clínica Total: shown only; booking, presence and changes are made there. */
    source?: 'clinica_total' | null;
    /** First appointment paid in advance: waiting or paid (Configurações → Pagamento). */
    payment?: 'pending' | 'paid' | null;
    /** A WhatsApp proof arrived for a pending payment; only the statement confirms it. */
    proofReceived?: boolean;
    paymentDueAt?: string | null;
    /** What decided a cancelled slot: only a recorded decision (cancel or reschedule) can be charged. */
    changeKind?: string | null;
    /** A cancellation made with less notice than the free period. */
    cancelCharged?: boolean | null;
    noShowChargeable?: boolean;
    cancelRequestedAt?: string | null;
    rescheduleRequestedAt?: string | null;
    /** Why it was cancelled (one of the known reasons), when cancelled. */
    cancelReason?: string | null;
    /** Why the person missed, registered by the team. */
    noShowReason?: string | null;
}

export const APPOINTMENT_ATTENDANCE = ['attended', 'no_show'] as const;
export type AppointmentAttendance = typeof APPOINTMENT_ATTENDANCE[number];
export const APPOINTMENT_ATTENDANCE_LABELS: Record<AppointmentAttendance, string> = { attended: 'Veio', no_show: 'Faltou' };

/** Attendance can be marked once the appointment has started, on confirmed appointments only. */
export function canMarkAttendance(item: { status: AppointmentStatus; start: string }, now: number): boolean {
    const at = Date.parse(item.start);
    return item.status === 'confirmed' && Number.isFinite(at) && at <= now;
}

export const VIDEO_URL_MAX = 500;
/** Only an https address without spaces is sent to a patient. */
export function cleanVideoUrl(value: unknown): string | null {
    const text = typeof value === 'string' ? value.trim() : '';
    if (!text || text.length > VIDEO_URL_MAX || /[\s<>"]/.test(text)) return null;
    try {
        const url = new URL(text);
        return url.protocol === 'https:' && !url.username && !url.password ? text : null;
    } catch { return null; }
}

/** The video room of an online appointment; null for in person or a professional without a link. */
export function videoLinkFor(professionals: readonly Pick<SchedulingProfessional, 'id' | 'videoUrl'>[], item: { modality?: string | null; professionalId?: string | null }): string | null {
    if (item.modality !== 'online') return null;
    return professionals.find((professional) => professional.id === item.professionalId)?.videoUrl || null;
}

/** Reminder text, also used inside the 24-hour window instead of the template. */
export function reminderMessage(item: { start: string; serviceName: string; professionalName: string }, timeZone: string, videoUrl: string | null = null): string {
    return `Olá! Lembrete do seu horário: ${item.serviceName} com ${item.professionalName}, ${formatSlotTime(item.start, timeZone)}.${videoUrl ? ` A consulta é online; entre por este link: ${videoUrl}` : ''} Responda CONFIRMO para confirmar ou escreva aqui se precisar remarcar.`;
}

/** The link alone, sent by the team from the appointment. */
export function videoLinkMessage(item: { start: string; serviceName: string; professionalName: string }, timeZone: string, videoUrl: string): string {
    return `Olá! Link da sua consulta online (${item.serviceName} com ${item.professionalName}, ${formatSlotTime(item.start, timeZone)}): ${videoUrl}`;
}

/** Values of the approved template body, in order: service, professional, date/time. */
export function reminderTemplateValues(item: { start: string; serviceName: string; professionalName: string }, timeZone: string): string[] {
    return [item.serviceName, item.professionalName, formatSlotTime(item.start, timeZone)];
}

/** A short contact answer that confirms attendance ("Confirmo", "sim, confirmado"). */
export function isAttendanceConfirmation(text: string): boolean {
    const value = text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z ]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!value || value.length > 40) return false;
    if (/\b(nao|cancel|remarc|desmarc)/.test(value)) return false;
    return /^(sim )?(confirmo|confirmado|confirmada|confirmar|confirmando|confirmadissimo|ok confirmo|sim)( sim)?( obrigad[oa])?$/.test(value);
}

/** System line written in the conversation when a booking is confirmed or cancelled. */
export function attendanceLine(attendance: AppointmentAttendance | null, item: { start: string; serviceName: string; professionalName: string }, timeZone: string): string {
    const what = `${item.serviceName} com ${item.professionalName}, ${formatSlotTime(item.start, timeZone)}`;
    if (attendance === 'attended') return `Presença registrada: veio a ${what}.`;
    if (attendance === 'no_show') return `Falta registrada: não veio a ${what}.`;
    return `Presença desmarcada: ${what}.`;
}

export function appointmentLine(kind: 'booked' | 'cancelled', item: { start: string; serviceName: string; professionalName: string }, timeZone: string, simulated: boolean, byAgent = false): string {
    const what = `${item.serviceName} com ${item.professionalName}, ${formatSlotTime(item.start, timeZone)}`;
    const suffix = simulated ? ' (agenda simulada)' : '';
    return kind === 'booked'
        ? `${byAgent ? 'O assistente agendou' : 'Agendado'}: ${what}${suffix}.`
        : `Agendamento cancelado: ${what}${suffix}.`;
}

/** Message the team may send to the contact after rescheduling. */
export function rescheduleMessage(item: { start: string; serviceName: string; professionalName: string }, timeZone: string): string {
    return `Seu horário foi remarcado: ${item.serviceName} com ${item.professionalName}, ${formatSlotTime(item.start, timeZone)}.`;
}

/** Message the team may send to the contact after booking. */
export function bookingMessage(item: { start: string; serviceName: string; professionalName: string }, timeZone: string): string {
    return `Seu horário está marcado: ${item.serviceName} com ${item.professionalName}, ${formatSlotTime(item.start, timeZone)}.`;
}

/** "3 a 12 anos", "a partir de 18 anos", "até 12 anos" or "Todas as idades". */
export function professionalAgeLabel(professional: Pick<SchedulingProfessional, 'ageMin' | 'ageMax'>): string {
    const { ageMin, ageMax } = professional;
    if (ageMin !== null && ageMax !== null) return ageMin === ageMax ? `${ageMin} anos` : `${ageMin} a ${ageMax} anos`;
    if (ageMin !== null) return `A partir de ${ageMin} anos`;
    if (ageMax !== null) return `Até ${ageMax} anos`;
    return 'Todas as idades';
}

const sameText = (a: string, b: string) =>
    a.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase() === b.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();

/**
 * Professionals who may attend a person: everything known must match
 * (service, unit, age). A criterion left unknown (null) does not filter; a
 * professional without units or age range attends any.
 */
export function matchingProfessionals(
    settings: Pick<SchedulingSettings, 'professionals'>,
    need: { serviceId?: string | null; unit?: string | null; age?: number | null; modality?: AppointmentModality | null; planId?: string | null },
): SchedulingProfessional[] {
    const found = settings.professionals.filter((professional) => {
        // A new person is never offered to who stopped taking new patients.
        if (professional.acceptsNewPatients === false) return false;
        if (need.planId && !attendsPlan(professional, need.planId)) return false;
        if (need.serviceId && !professional.serviceIds.includes(need.serviceId)) return false;
        if (need.unit && professional.units.length && !professional.units.some((unit) => sameText(unit, need.unit!))) return false;
        if (typeof need.age === 'number') {
            if (professional.ageMin !== null && need.age < professional.ageMin) return false;
            if (professional.ageMax !== null && need.age > professional.ageMax) return false;
        }
        if (need.modality === 'online') {
            if (professional.onlineMinAge === null || professional.onlineMinAge === undefined) return false;
            if (typeof need.age === 'number' && need.age < professional.onlineMinAge) return false;
        } else if (professional.attendsInPerson === false && (need.modality === 'in_person' || need.unit)) {
            // Only online: never at a unit.
            return false;
        }
        return true;
    });
    // Preferred public first; the others stay, in the same order.
    return typeof need.age === 'number'
        ? [...found.filter((item) => prefers(item, need.age!)), ...found.filter((item) => !prefers(item, need.age!))]
        : found;
}

/** The age is inside the professional's preferred public (no preference: false). */
export function prefers(professional: Pick<SchedulingProfessional, 'preferredAgeMin' | 'preferredAgeMax'>, age: number): boolean {
    const min = professional.preferredAgeMin ?? null;
    const max = professional.preferredAgeMax ?? null;
    if (min === null && max === null) return false;
    return (min === null || age >= min) && (max === null || age <= max);
}

/** The restricted unit with this name, if any (accents and case ignored). */
export function restrictedUnitOf(settings: Partial<Pick<SchedulingSettings, 'restrictedUnits'>>, unit: string | null | undefined): RestrictedUnit | null {
    if (!unit) return null;
    return (settings.restrictedUnits ?? []).find((item) => sameText(item.name, unit)) ?? null;
}
