/**
 * Professional payouts (repasse): once a month the clinic closes the sessions a professional attended,
 * applies the professional's percentage, alerts the professional on WhatsApp to issue the service invoice
 * (NFS-e) and send it back, and the Financeiro marks the payout as paid. Pure helpers only.
 */

export const PROFESSIONAL_PAYOUT_SETTINGS_KEY = 'professional_payouts';
export const PAYOUT_STATUSES = ['waiting_invoice', 'invoice_received', 'paid'] as const;
export type PayoutStatus = typeof PAYOUT_STATUSES[number];
export const PAYOUT_STATUS_LABELS: Record<PayoutStatus, string> = {
    waiting_invoice: 'Aguardando nota',
    invoice_received: 'Nota recebida',
    paid: 'Paga',
};
export const PAYOUT_ALERT_LABELS = { pending: 'Alerta pendente', sent: 'Alerta enviado', failed: 'Alerta não enviado', no_phone: 'Sem WhatsApp cadastrado' } as const;
export type PayoutAlertStatus = keyof typeof PAYOUT_ALERT_LABELS;

export const PAYOUT_COVERAGES = ['particular', 'plan'] as const;
export type PayoutCoverage = typeof PAYOUT_COVERAGES[number];
export const PAYOUT_COVERAGE_LABELS: Record<PayoutCoverage, string> = { particular: 'Particular', plan: 'Convênio' };
/** Reminders stop after this many; the Financeiro can still alert by hand. */
export const MAX_PAYOUT_REMINDERS = 3;

/** Where a session happened for the payout: the clinic's premises, the professional's own office, or online. */
export const PAYOUT_PLACES = ['clinic', 'office', 'online'] as const;
export type PayoutPlace = typeof PAYOUT_PLACES[number];
export const PAYOUT_PLACE_LABELS: Record<PayoutPlace, string> = { clinic: 'Clínica', office: 'Consultório', online: 'Online' };
export type ServicePercents = Partial<Record<PayoutPlace, number>>;

/** The place of a session: online wins; in person is the clinic unless the office was chosen (empty = clinic). */
export const payoutPlaceOf = (modality: string | null | undefined, place: string | null | undefined): PayoutPlace =>
    modality === 'online' ? 'online' : place === 'professional_office' ? 'office' : 'clinic';

export interface ProfessionalPayoutSettings {
    enabled: boolean;
    /** Day of the month the previous month is closed (1 to 28). */
    closingDay: number;
    /** Closing day of the health-plan sessions; null follows `closingDay`. */
    planClosingDay: number | null;
    /** Days the professional has to send the invoice, counted from the closing (1 to 60). */
    invoiceDueDays: number;
    /** While the invoice is missing, the alert is repeated this often in days (0 turns the reminders off). */
    reminderEveryDays: number;
    /** Expected payment date: days after the invoice is received (0 to 60). */
    paymentDays: number;
    /** Percentage of each attended session; a professional without their own uses this one. */
    defaultPercent: number;
    /** Percentage by professional id; when set it wins over the table of services. */
    percents: Record<string, number>;
    /** Percentage by service id and place; a missing cell uses `defaultPercent`. */
    servicePercents: Record<string, ServicePercents>;
}

export const DEFAULT_PAYOUT_SETTINGS: ProfessionalPayoutSettings = {
    enabled: false, closingDay: 5, planClosingDay: null, invoiceDueDays: 7, reminderEveryDays: 3, paymentDays: 5, defaultPercent: 60, percents: {}, servicePercents: {},
};

const percent = (value: unknown): number | null => {
    const number = typeof value === 'string' ? Number(value.replace(',', '.')) : Number(value);
    return Number.isFinite(number) && number >= 0 && number <= 100 ? Math.round(number * 100) / 100 : null;
};

const whole = (value: unknown, min: number, max: number): number | null => {
    if (value === null || value === undefined || value === '') return null;
    const number = Number(value);
    return Number.isInteger(number) && number >= min && number <= max ? number : null;
};

export function sanitizePayoutSettings(value: unknown): ProfessionalPayoutSettings {
    const raw = (value && typeof value === 'object' ? value : {}) as Record<string, unknown>;
    const percents: Record<string, number> = {};
    const source = raw.percents && typeof raw.percents === 'object' ? raw.percents as Record<string, unknown> : {};
    for (const [id, item] of Object.entries(source).slice(0, 100)) {
        const parsed = percent(item);
        if (/^[\w-]{1,40}$/.test(id) && parsed !== null) percents[id] = parsed;
    }
    const servicePercents: Record<string, ServicePercents> = {};
    const tableSource = raw.servicePercents && typeof raw.servicePercents === 'object' ? raw.servicePercents as Record<string, unknown> : {};
    for (const [id, item] of Object.entries(tableSource).slice(0, 40)) {
        if (!/^[\w-]{1,40}$/.test(id) || !item || typeof item !== 'object') continue;
        const cells: ServicePercents = {};
        for (const place of PAYOUT_PLACES) {
            const cell = (item as Record<string, unknown>)[place];
            const parsed = cell === null || cell === undefined || cell === '' ? null : percent(cell);
            if (parsed !== null) cells[place] = parsed;
        }
        if (Object.keys(cells).length) servicePercents[id] = cells;
    }
    return {
        enabled: raw.enabled === true,
        closingDay: whole(raw.closingDay, 1, 28) ?? DEFAULT_PAYOUT_SETTINGS.closingDay,
        planClosingDay: whole(raw.planClosingDay, 1, 28),
        invoiceDueDays: whole(raw.invoiceDueDays, 1, 60) ?? DEFAULT_PAYOUT_SETTINGS.invoiceDueDays,
        reminderEveryDays: whole(raw.reminderEveryDays, 0, 30) ?? DEFAULT_PAYOUT_SETTINGS.reminderEveryDays,
        paymentDays: whole(raw.paymentDays, 0, 60) ?? DEFAULT_PAYOUT_SETTINGS.paymentDays,
        defaultPercent: percent(raw.defaultPercent) ?? DEFAULT_PAYOUT_SETTINGS.defaultPercent,
        percents,
        servicePercents,
    };
}

export const percentFor = (settings: ProfessionalPayoutSettings, professionalId: string): number => settings.percents[professionalId] ?? settings.defaultPercent;

/** The percentage of one session: the professional's own, else the service × place table, else the clinic default. */
export const percentForSession = (settings: ProfessionalPayoutSettings, professionalId: string, serviceId: string | null | undefined, place: PayoutPlace): number =>
    settings.percents[professionalId] ?? (serviceId ? settings.servicePercents[serviceId]?.[place] : undefined) ?? settings.defaultPercent;

/** The professional's part of a base in cents, rounded down so the clinic never pays a cent more than the percentage. */
export const payoutAmountCents = (baseCents: number, percentValue: number): number =>
    Math.max(0, Math.floor((Math.max(0, baseCents) * Math.round(percentValue * 100)) / 10_000));

/** One attended session as the statement of a payout shows it: no patient, only date, service, place and money. */
export interface PayoutLine {
    appointmentId: string;
    professionalId: string;
    coverage: PayoutCoverage;
    startsAt: string;
    serviceName: string;
    place: PayoutPlace;
    /** Null on the three money fields: the session had no registered value and is left out of the total. */
    baseCents: number | null;
    percent: number | null;
    amountCents: number | null;
}

export interface PayoutLineSession {
    id: string; professionalId: string; startsAt: string; serviceId: string | null; serviceName: string; modality: string | null; place: string | null;
}

/** What one session adds to a payout: a plan session counts at the plan's value for the clinic, a private one at what was set for the patient. */
export function payoutLineOf(settings: ProfessionalPayoutSettings, session: PayoutLineSession, price: { kind: string; amount: number | string; clinic: number | string | null } | undefined): PayoutLine {
    const coverage: PayoutCoverage = price?.kind === 'plan' ? 'plan' : 'particular';
    const place = payoutPlaceOf(session.modality, session.place);
    // A plan session whose value for the clinic was never registered is "without value", not a session worth zero.
    const raw = price ? (price.kind === 'plan' ? price.clinic : price.amount) : null;
    const value = raw === null || raw === '' ? NaN : Number(raw);
    const line: PayoutLine = {
        appointmentId: session.id, professionalId: session.professionalId, coverage, startsAt: session.startsAt, serviceName: session.serviceName.slice(0, 120), place,
        baseCents: null, percent: null, amountCents: null,
    };
    if (Number.isFinite(value) && value >= 0) {
        // The percentage depends on the service and on where the session was held; each session is rounded down on its own.
        const percent = percentForSession(settings, session.professionalId, session.serviceId, place);
        line.baseCents = value;
        line.percent = percent;
        line.amountCents = payoutAmountCents(value, percent);
    }
    return line;
}

export interface PayoutTotals { sessions: number; unpriced: number; baseCents: number; amountCents: number; lines: PayoutLine[] }

/** Lines grouped by professional and coverage; the totals of a payout are always the sum of its lines. */
export function totalsByPayout(lines: PayoutLine[]): Map<string, PayoutTotals> {
    const byKey = new Map<string, PayoutTotals>();
    for (const line of lines) {
        const key = `${line.professionalId}|${line.coverage}`;
        const entry = byKey.get(key) ?? { sessions: 0, unpriced: 0, baseCents: 0, amountCents: 0, lines: [] };
        entry.sessions++;
        if (line.baseCents === null || line.amountCents === null) entry.unpriced++;
        else { entry.baseCents += line.baseCents; entry.amountCents += line.amountCents; }
        entry.lines.push(line);
        byKey.set(key, entry);
    }
    return byKey;
}

/** First day of the month before `year-month`, as YYYY-MM-DD. */
export function previousMonthStart(year: number, month: number): string {
    const date = new Date(Date.UTC(year, month - 2, 1));
    return `${date.getUTCFullYear()}-${String(date.getUTCMonth() + 1).padStart(2, '0')}-01`;
}

/** The one day of the month a coverage closes, the same for every professional (plan sessions: the plan day, else the general one). */
export const closingDayFor = (settings: ProfessionalPayoutSettings, coverage: PayoutCoverage): number =>
    coverage === 'plan' ? settings.planClosingDay ?? settings.closingDay : settings.closingDay;

/** The period closes when the closing day of the next month arrives. */
export const closingReached = (closingDay: number, day: number): boolean => day >= closingDay;

/** YYYY-MM-DD plus whole days (calendar arithmetic, no time zone involved). */
export function addDays(date: string, days: number): string {
    const [year, month, day] = date.split('-').map(Number);
    return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

export const dateLabel = (date: string): string => `${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}`;

const MONTHS = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro', 'outubro', 'novembro', 'dezembro'];
export const periodLabel = (periodStart: string): string => `${MONTHS[Number(periodStart.slice(5, 7)) - 1] ?? ''} de ${periodStart.slice(0, 4)}`;

const brl = (cents: number) => (cents / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const firstName = (name: string) => name.replace(/\s*\(.*\)\s*$/, '').trim().split(/\s+/)[0] || '';

/** The alert the professional receives. The amount is the clinic's calculation; the file goes back in the same conversation. */
export function payoutAlertText(input: { professionalName: string; periodStart: string; sessions: number; amountCents: number; deductionCents?: number; coverage?: PayoutCoverage; dueOn?: string | null; reminder?: boolean }): string {
    const name = firstName(input.professionalName);
    const kind = input.coverage === 'plan' ? ' (convênio)' : input.coverage === 'particular' ? ' (particular)' : '';
    return [
        input.reminder
            ? `Olá${name ? `, ${name}` : ''}! Lembrete: ainda não recebemos sua nota de ${periodLabel(input.periodStart)}${kind}.`
            : `Olá${name ? `, ${name}` : ''}! Fechamos ${periodLabel(input.periodStart)}${kind}.`,
        `Sessões atendidas: ${input.sessions}. Valor do repasse: ${brl(input.amountCents)}${input.deductionCents ? ` (já com o desconto de ${brl(input.deductionCents)} de sessões recusadas pelo plano)` : ''}.`,
        `Emita sua nota fiscal de serviço desse valor e envie o PDF aqui, nesta conversa${input.dueOn ? ` até ${dateLabel(input.dueOn)}` : ''}. Depois que o Financeiro conferir, o pagamento é feito.`,
    ].join('\n');
}

export const payoutReceivedText = (periodStart: string, expectedPayOn?: string | null): string =>
    `Recebemos sua nota de ${periodLabel(periodStart)}. O Financeiro vai conferir e fazer o pagamento${expectedPayOn ? ` até ${dateLabel(expectedPayOn)}` : ''}.`;
