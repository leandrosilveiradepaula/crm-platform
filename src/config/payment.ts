/**
 * Payment policy of the organization: how each patient pays (a field on the
 * record), how the first appointment (the clinic's triage) is paid, and when
 * a cancellation is charged. No payment gateway: the instructions are the
 * clinic's own text (Pix key, link) and the team marks what was paid.
 * Stored in app_settings under `payment_policy`.
 */

export const PAYMENT_SETTINGS_KEY = 'payment_policy';

/**
 * Monthly fields (due day, WhatsApp billing) only exist for a patient on a
 * monthly plan: the chosen policy, or the legacy text before activation.
 */
export function hasMonthlyPlan(plan: { policiesActive: boolean; trigger?: string | null; method?: string | null }): boolean {
    return plan.policiesActive ? plan.trigger === 'monthly' : plan.method?.trim().toLocaleLowerCase('pt-BR') === 'mensal';
}

/** Optional preference only; this does not calculate or create a charge. */
export const DEFAULT_MONTHLY_DUE_DAY = 5;
export function isMonthlyDueDay(value: unknown): value is number | null {
    return value === null || (typeof value === 'number' && Number.isInteger(value) && value >= 1 && value <= 31);
}

export const FIRST_VISIT_PAYMENT_MODES = ['advance', 'on_day', 'free'] as const;
export type FirstVisitPaymentMode = typeof FIRST_VISIT_PAYMENT_MODES[number];
export const FIRST_VISIT_PAYMENT_LABELS: Record<FirstVisitPaymentMode, { name: string; hint: string }> = {
    advance: { name: 'Antecipado', hint: 'O horário fica aguardando pagamento e é liberado se não for pago no prazo.' },
    on_day: { name: 'No dia da consulta', hint: 'Agenda normalmente; o pagamento é feito na consulta.' },
    free: { name: 'Sem cobrança', hint: 'A primeira consulta não é cobrada.' },
};

/** How long an unpaid first appointment stays held. */
export const PAYMENT_HOLD_HOURS = [2, 6, 12, 24, 48] as const;
/** Notice that makes a cancellation free of charge. */
export const CANCELLATION_FREE_HOURS = [12, 24, 48, 72] as const;

export interface PaymentSettings {
    /** Options of the "Forma de pagamento" field on the record. */
    methods: string[];
    firstVisit: {
        mode: FirstVisitPaymentMode;
        holdHours: number;
        /** What the assistant sends to pay in advance (Pix key, link, amount). */
        instructions: string;
    };
    cancellation: {
        /** Late cancellations are charged. */
        enabled: boolean;
        /** At least this many hours before the appointment, cancelling is free. */
        freeHours: number;
    };
    /** First local calendar day considered for future monthly billing; setting it does not issue charges. */
    monthlyBilling: {
        startsOn: string | null;
        /** Creates the Pix request on/after each patient's monthly due date. Never sends it. */
        automaticPixIssuanceEnabled: boolean;
        /** Sends newly issued monthly Pix charges only to patients with recorded WhatsApp authorization. */
        automaticPixWhatsAppEnabled: boolean;
        /** Approved Meta template for messages sent after the 24-hour customer service window. */
        pixWhatsAppTemplateName: string | null;
        pixWhatsAppTemplateLanguage: string;
        /** Public Pix details used to prepare a manual, patient-paid Pix request. */
        pixRecipient: { key: string; name: string; city: string };
        /** Organization-scoped receiving profiles for bank-generated Pix requests. */
        pixRecipientProfiles: PixRecipientProfile[];
    };
}

export interface PixRecipientProfile {
    id: string;
    institution: string;
    nickname: string;
    key: string;
    name: string;
    city: string;
    active: boolean;
}

export const PAYMENT_LIMITS = {
    methods: 10, method: 60, instructions: 600, pixKey: 77, pixName: 25, pixCity: 15,
    pixProfiles: 20, pixInstitution: 80, pixNickname: 60,
} as const;

export const DEFAULT_PAYMENT_SETTINGS: PaymentSettings = Object.freeze({
    methods: ['Ao final de cada consulta', 'No agendamento', 'Mensal'],
    firstVisit: { mode: 'on_day', holdHours: 24, instructions: '' },
    cancellation: { enabled: true, freeHours: 48 },
    monthlyBilling: {
        startsOn: null, automaticPixIssuanceEnabled: false, automaticPixWhatsAppEnabled: false,
        pixWhatsAppTemplateName: null, pixWhatsAppTemplateLanguage: 'pt_BR',
        pixRecipient: { key: '', name: '', city: '' }, pixRecipientProfiles: [],
    },
}) as PaymentSettings;

const record = (value: unknown): Record<string, unknown> =>
    value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
const text = (value: unknown, max: number) => typeof value === 'string' ? value.replace(/\u0000/g, '').trim().slice(0, max) : '';
const pixText = (value: unknown, max: number) => typeof value === 'string'
    ? Array.from(value.replace(/[\u0000-\u001f\u007f]/g, '').trim()).slice(0, max).join('') : '';
export function isMonthlyBillingStartDate(value: unknown): value is string | null {
    if (value === null) return true;
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = Date.parse(`${value}T00:00:00.000Z`);
    return Number.isFinite(parsed) && new Date(parsed).toISOString().slice(0, 10) === value;
}
const oneOf = <T extends number | string>(value: unknown, options: readonly T[], fallback: T): T =>
    (options as readonly unknown[]).includes(value) ? value as T : fallback;

export function sanitizePaymentSettings(value: unknown): PaymentSettings {
    const raw = record(value);
    const first = record(raw.firstVisit);
    const cancellation = record(raw.cancellation);
    const monthlyBilling = record(raw.monthlyBilling);
    const pixRecipient = record(monthlyBilling.pixRecipient);
    const profilesValue = Array.isArray(monthlyBilling.pixRecipientProfiles) ? monthlyBilling.pixRecipientProfiles : [];
    const templateName = typeof monthlyBilling.pixWhatsAppTemplateName === 'string'
        ? monthlyBilling.pixWhatsAppTemplateName.trim().toLowerCase() : '';
    const templateLanguage = typeof monthlyBilling.pixWhatsAppTemplateLanguage === 'string'
        ? monthlyBilling.pixWhatsAppTemplateLanguage.trim() : '';
    const seen = new Set<string>();
    const methods = Array.isArray(raw.methods)
        ? raw.methods.map((item) => text(item, PAYMENT_LIMITS.method)).filter((item) => {
            const key = item.toLowerCase();
            if (!item || seen.has(key)) return false;
            seen.add(key);
            return true;
        }).slice(0, PAYMENT_LIMITS.methods)
        : [...DEFAULT_PAYMENT_SETTINGS.methods];
    const instructions = text(first.instructions, PAYMENT_LIMITS.instructions);
    let mode = oneOf(first.mode, FIRST_VISIT_PAYMENT_MODES, DEFAULT_PAYMENT_SETTINGS.firstVisit.mode);
    // Paying in advance needs instructions to send; without them nothing would tell the person how to pay.
    if (mode === 'advance' && !instructions) mode = 'on_day';
    return {
        methods,
        firstVisit: { mode, holdHours: oneOf(first.holdHours, PAYMENT_HOLD_HOURS, DEFAULT_PAYMENT_SETTINGS.firstVisit.holdHours), instructions },
        cancellation: {
            enabled: typeof cancellation.enabled === 'boolean' ? cancellation.enabled : DEFAULT_PAYMENT_SETTINGS.cancellation.enabled,
            freeHours: oneOf(cancellation.freeHours, CANCELLATION_FREE_HOURS, DEFAULT_PAYMENT_SETTINGS.cancellation.freeHours),
        },
        monthlyBilling: {
            startsOn: isMonthlyBillingStartDate(monthlyBilling.startsOn) ? monthlyBilling.startsOn : null,
            automaticPixIssuanceEnabled: monthlyBilling.automaticPixIssuanceEnabled === true,
            automaticPixWhatsAppEnabled: monthlyBilling.automaticPixWhatsAppEnabled === true,
            pixWhatsAppTemplateName: /^[a-z0-9_]{1,512}$/.test(templateName) ? templateName : null,
            pixWhatsAppTemplateLanguage: /^[a-z]{2,3}(_[A-Z]{2})?$/.test(templateLanguage)
                ? templateLanguage : DEFAULT_PAYMENT_SETTINGS.monthlyBilling.pixWhatsAppTemplateLanguage,
            pixRecipient: {
                key: pixText(pixRecipient.key, PAYMENT_LIMITS.pixKey),
                name: pixText(pixRecipient.name, PAYMENT_LIMITS.pixName),
                city: pixText(pixRecipient.city, PAYMENT_LIMITS.pixCity),
            },
            pixRecipientProfiles: (() => {
                const seenIds = new Set<string>();
                const profiles = profilesValue.flatMap((candidate): PixRecipientProfile[] => {
                    const item = record(candidate);
                    const id = typeof item.id === 'string' && /^[A-Za-z0-9_-]{8,64}$/.test(item.id) ? item.id : '';
                    if (!id || seenIds.has(id)) return [];
                    seenIds.add(id);
                    return [{
                        id,
                        institution: text(item.institution, PAYMENT_LIMITS.pixInstitution),
                        nickname: text(item.nickname, PAYMENT_LIMITS.pixNickname),
                        key: pixText(item.key, PAYMENT_LIMITS.pixKey),
                        name: pixText(item.name, PAYMENT_LIMITS.pixName),
                        city: pixText(item.city, PAYMENT_LIMITS.pixCity),
                        active: item.active === true,
                    }];
                }).slice(0, PAYMENT_LIMITS.pixProfiles);
                // Settings written before recipient profiles existed remain a usable default.
                if (profiles.length || !pixText(pixRecipient.key, PAYMENT_LIMITS.pixKey)
                    || !pixText(pixRecipient.name, PAYMENT_LIMITS.pixName) || !pixText(pixRecipient.city, PAYMENT_LIMITS.pixCity)) return profiles;
                return [{
                    id: 'legacy-pix-recipient', institution: '', nickname: 'Recebedor padrão atual',
                    key: pixText(pixRecipient.key, PAYMENT_LIMITS.pixKey), name: pixText(pixRecipient.name, PAYMENT_LIMITS.pixName),
                    city: pixText(pixRecipient.city, PAYMENT_LIMITS.pixCity), active: true,
                }];
            })(),
        },
    };
}

export function isPixRecipientReady(value: PaymentSettings['monthlyBilling']['pixRecipient']): boolean {
    return Boolean(value.key.trim() && value.name.trim() && value.city.trim());
}

/** Typed reais ("79,90") in cents; 0 when empty, malformed or out of range. */
export function parseAmountCents(value: string): number {
    const cents = /^\d{1,6}([,.]\d{1,2})?$/.test(value) ? Math.round(Number(value.replace(',', '.')) * 100) : 0;
    return cents <= 10_000_000 ? cents : 0;
}

/** Longest reason kept with a registered or withdrawn notice. */
export const CHANGE_NOTICE_REASON_MAX = 100;

export type ChangeConfirmation = {
    /** The outcome the screen showed. The database aborts when it records another one: a guard, never a choice. */
    expectedCharged: boolean;
    resolution?: 'credit' | 'refund';
    amountCents?: number;
};

/** Elapsed hours between instants, including across offset changes. Invalid dates block automation. */
export function insideNoticePeriod(startsAt: string, freeHours: number, now = Date.now()): boolean {
    const start = Date.parse(startsAt);
    return !Number.isFinite(start) || !Number.isFinite(now) || start - now < freeHours * 3_600_000;
}

/** Cancellation and rescheduling have the same consequence for the original slot. */
export function changeChargeDue(settings: Pick<PaymentSettings, 'cancellation'>, startsAt: string,
    noticeAt: number, clinic: boolean): boolean {
    return settings.cancellation.enabled && !clinic && insideNoticePeriod(startsAt, settings.cancellation.freeHours, noticeAt);
}

/** Only the frozen decision counts for a cancellation, whatever today's policy. */
export function appointmentChargeable(status: string, attendance: string | null, cancelCharged?: boolean | null, changeKind?: string | null): boolean {
    return status === 'cancelled' ? cancelCharged === true && changeKind != null
        : status === 'confirmed' && (attendance === 'attended' || attendance === 'no_show');
}

/** A cancellation made now is charged: the rule is on and the notice is shorter than the free period. */
export function cancellationCharged(settings: Pick<PaymentSettings, 'cancellation'>, startsAt: string, now = Date.now()): boolean {
    return Number.isFinite(Date.parse(startsAt)) && changeChargeDue(settings, startsAt, now, false);
}

/** The cancellation rule in the clinic's words, for the team and for the assistant. */
export function cancellationRuleText(settings: Pick<PaymentSettings, 'cancellation'>): string | null {
    if (!settings.cancellation.enabled) return null;
    const hours = settings.cancellation.freeHours;
    return `Cancelamentos e remarcações do paciente com menos de ${hours} horas de antecedência geram cobrança do horário original. A nova sessão é cobrada separadamente.`;
}

/**
 * Until when an unpaid first appointment stays held: the hold period, but
 * never later than two hours before it starts.
 */
export function paymentDueAt(settings: Pick<PaymentSettings, 'firstVisit'>, startsAt: string, now = Date.now()): string {
    const start = Date.parse(startsAt);
    const due = Math.min(now + settings.firstVisit.holdHours * 3_600_000, start - 2 * 3_600_000);
    return new Date(Math.max(due, now + 30 * 60_000)).toISOString();
}

/** What the assistant must know about payment, added to its instructions. */
export function paymentAgentNote(settings: PaymentSettings, policyNames: string[] | null = null): string {
    const lines = ['', 'Pagamento:'];
    if (policyNames !== null) {
        if (policyNames.length) lines.push(`- Políticas de pagamento disponíveis: ${policyNames.join('; ')}.`);
    } else if (settings.methods.length) lines.push(`- Formas de pagamento aceitas para quem é paciente: ${settings.methods.join('; ')}.`);
    if (settings.firstVisit.mode === 'advance') lines.push('- A primeira consulta é paga antecipadamente. Quando agendar, o sistema devolve as instruções de pagamento: envie-as com o prazo.');
    if (settings.firstVisit.mode === 'on_day') lines.push('- A primeira consulta é paga no dia.');
    if (settings.firstVisit.mode === 'free') lines.push('- A primeira consulta não é cobrada.');
    if (settings.cancellation.enabled) lines.push('- Regra de cancelamento e remarcação: nunca fale de cobrança ou isenção. Encaminhe dúvidas à recepção.');
    return lines.join('\n');
}

export type AppointmentPaymentStatus = 'pending' | 'paid';
export const APPOINTMENT_PAYMENT_LABELS: Record<AppointmentPaymentStatus, string> = { pending: 'Aguardando pagamento', paid: 'Pago' };
