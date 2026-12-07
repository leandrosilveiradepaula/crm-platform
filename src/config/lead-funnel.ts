/**
 * Lead funnel: the Kanban columns of the Leads screen, per organization.
 *
 * Each column is a value of `leads.status` (free text in the database). The
 * stored keys are shared by every preset, so switching presets only renames
 * columns and adds or removes intermediate steps: no lead is rewritten and
 * the existing conversion flow (which stores `Convertido`) keeps working.
 *
 * Presets describe a business segment (a "vertical") as configuration. The
 * platform never hardcodes a customer: a clinic is an organization that chose
 * the `psychology_clinic` preset in Settings, stored in `app_settings` under
 * the key `lead_funnel`.
 */

export const LEAD_FUNNEL_PRESETS = ['generic', 'psychology_clinic'] as const;
export type LeadFunnelPresetId = typeof LEAD_FUNNEL_PRESETS[number];

/** Visual tone of a column; mapped to design-system stage tokens in the UI. */
export type LeadStageTone = 'new' | 'qualification' | 'proposal' | 'negotiation' | 'won' | 'lost';

/**
 * Open stages are worked on; won is the conversion; closed is a later end
 * after conversion (e.g. care finished); lost leaves the funnel with a reason.
 */
export type LeadStageKind = 'open' | 'won' | 'closed' | 'lost';

export interface LeadStage {
    /** Stored `leads.status` value. */
    key: string;
    label: string;
    description: string;
    tone: LeadStageTone;
    kind: LeadStageKind;
    /** Phase of the journey board (care layout); derived from `kind` when absent. */
    phase?: LeadJourneyPhase;
    /** What the team usually does next for someone in this stage. */
    nextStep?: string;
}

/** The journey board groups stages in three phases; lost stages sit apart as exits. */
export type LeadJourneyPhase = 'arrival' | 'care' | 'after';

/**
 * Who a lead is. `company`: a business with a contact person (B2B; company,
 * contact and e-mail required). `person`: an individual (B2C, e.g. a patient;
 * name and phone required, company and e-mail optional).
 */
export const LEAD_CONTACT_MODELS = ['company', 'person'] as const;
export type LeadContactModel = typeof LEAD_CONTACT_MODELS[number];

export const LEAD_CONTACT_MODEL_LABELS: Readonly<Record<LeadContactModel, string>> = Object.freeze({
    company: 'Empresas (B2B): empresa, contato e e-mail obrigatórios',
    person: 'Pessoas físicas: nome e telefone/WhatsApp obrigatórios',
});

export interface LeadFunnelPreset {
    id: LeadFunnelPresetId;
    name: string;
    description: string;
    contactModel: LeadContactModel;
    stages: readonly LeadStage[];
    /** Reasons offered when a lead leaves the funnel (stored in `leads.lost_reason`). */
    lossReasons: readonly string[];
    /** Reasons offered when care ends (closed stage, "Encerrado / alta"); stored in `leads.lost_reason` too. */
    endReasons?: readonly string[];
}

/** Stored values every preset understands. */
export const LEAD_STATUS_NEW = 'Novo' as const;
export const LEAD_STATUS_CONTACTED = 'Em Contato' as const;
export const LEAD_STATUS_QUALIFIED = 'Qualificado' as const;
export const LEAD_STATUS_CONVERTED = 'Convertido' as const;
export const LEAD_STATUS_LOST = 'Perdido' as const;
export const LEAD_STATUS_TRIAGE = 'Triagem' as const;
export const LEAD_STATUS_EVALUATION_SCHEDULED = 'Avaliação agendada' as const;
export const LEAD_STATUS_ENDED = 'Encerrado' as const;
export const LEAD_STATUS_REACTIVATION = 'Reativação autorizada' as const;
export const LEAD_LOSS_REASON_OTHER = 'Outro' as const;
export const LEAD_LOSS_REASON_MAX_LENGTH = 80;

/**
 * Older stored values shown in the column that replaced them. They are not
 * rewritten; moving the card stores the column key.
 */
export const LEAD_STATUS_ALIASES: Readonly<Record<string, string>> = Object.freeze({
    Desqualificado: LEAD_STATUS_LOST,
});

const freezeStages = (stages: LeadStage[]): readonly LeadStage[] =>
    Object.freeze(stages.map((stage) => Object.freeze(stage)));

const GENERIC: LeadFunnelPreset = Object.freeze({
    id: 'generic',
    name: 'Comercial (qualquer negócio)',
    description: 'Etapas neutras de qualificação de interessados até a conversão em cliente.',
    contactModel: 'company',
    stages: freezeStages([
        { key: LEAD_STATUS_NEW, label: 'Novo', description: 'Acabou de chegar, ainda sem contato.', tone: 'new', kind: 'open' },
        { key: LEAD_STATUS_CONTACTED, label: 'Em contato', description: 'Primeira conversa em andamento.', tone: 'qualification', kind: 'open' },
        { key: LEAD_STATUS_QUALIFIED, label: 'Qualificado', description: 'Tem interesse e perfil para comprar.', tone: 'proposal', kind: 'open' },
        { key: LEAD_STATUS_CONVERTED, label: 'Convertido', description: 'Virou cliente ou oportunidade.', tone: 'won', kind: 'won' },
        { key: LEAD_STATUS_LOST, label: 'Perdido', description: 'Não seguiu ou não tem perfil.', tone: 'lost', kind: 'lost' },
    ]),
    lossReasons: Object.freeze(['Sem resposta', 'Sem orçamento', 'Escolheu outra empresa', 'Sem perfil', LEAD_LOSS_REASON_OTHER]),
});

/**
 * Clinics of psychological care: the patient journey from the first contact
 * (campaign, site, WhatsApp) through administrative triage and the scheduled
 * evaluation to ongoing care, discharge and authorized reactivation.
 * Administrative journey only: no clinical record, diagnosis or health data
 * belongs to these stages; the clinic's own scheduling system stays the
 * official agenda.
 */
const PSYCHOLOGY_CLINIC: LeadFunnelPreset = Object.freeze({
    id: 'psychology_clinic',
    name: 'Clínica de psicologia (jornada do paciente)',
    description: 'Do primeiro contato à avaliação agendada, acompanhamento, encerramento e reativação autorizada.',
    contactModel: 'person',
    stages: freezeStages([
        { key: LEAD_STATUS_NEW, label: 'Novo contato', description: 'Chegou (campanha, site, WhatsApp) e ainda não foi atendido.', tone: 'new', kind: 'open', phase: 'arrival', nextStep: 'Responder o primeiro contato' },
        { key: LEAD_STATUS_CONTACTED, label: 'Em atendimento', description: 'Conversa em andamento com o agente ou a recepção.', tone: 'qualification', kind: 'open', phase: 'arrival', nextStep: 'Levar para a triagem' },
        { key: LEAD_STATUS_TRIAGE, label: 'Triagem', description: 'Triagem administrativa: serviço, unidade, modalidade e convênio.', tone: 'qualification', kind: 'open', phase: 'arrival', nextStep: 'Agendar avaliação' },
        { key: LEAD_STATUS_EVALUATION_SCHEDULED, label: 'Avaliação agendada', description: 'Avaliação marcada na agenda oficial da clínica.', tone: 'proposal', kind: 'open', phase: 'care', nextStep: 'Confirmar a avaliação' },
        { key: LEAD_STATUS_CONVERTED, label: 'Em acompanhamento', description: 'Paciente em atendimento contínuo.', tone: 'won', kind: 'won', phase: 'care' },
        { key: LEAD_STATUS_ENDED, label: 'Encerrado / alta', description: 'Acompanhamento encerrado.', tone: 'negotiation', kind: 'closed', phase: 'after' },
        { key: LEAD_STATUS_REACTIVATION, label: 'Reativação autorizada', description: 'Ex-paciente que autorizou novo contato.', tone: 'proposal', kind: 'open', phase: 'after', nextStep: 'Retomar o contato' },
        { key: LEAD_STATUS_LOST, label: 'Não agendou', description: 'Saiu antes de agendar; registre o motivo.', tone: 'lost', kind: 'lost' },
    ]),
    lossReasons: Object.freeze([
        'Sem horário adequado', 'Solicitou valores', 'Vai avaliar', 'Sem resposta',
        'Convênio não atendido', 'Desistência', LEAD_LOSS_REASON_OTHER,
    ]),
    endReasons: Object.freeze([
        'Alta combinada', 'Parou de vir', 'Foi para outro lugar', 'Dinheiro', 'Trabalho ou horário', 'Mudou de cidade',
        'Não se adaptou ao profissional', 'Não viu resultado', LEAD_LOSS_REASON_OTHER,
    ]),
});

export const LEAD_FUNNEL_PRESET_DEFINITIONS: Readonly<Record<LeadFunnelPresetId, LeadFunnelPreset>> = Object.freeze({
    generic: GENERIC,
    psychology_clinic: PSYCHOLOGY_CLINIC,
});

export const DEFAULT_LEAD_FUNNEL_PRESET: LeadFunnelPresetId = 'generic';
export const LEAD_STAGE_LABEL_MAX_LENGTH = 40;

/** Shape stored in `app_settings.value` for key `lead_funnel`. */
export interface LeadFunnelSettings {
    preset?: LeadFunnelPresetId | string | null;
    /** Column label overrides by stored key. */
    labels?: Record<string, string | null> | null;
    /** Overrides the preset's contact model; omitted when equal to it. */
    contactModel?: LeadContactModel | string | null;
    /** Days without an answer from the contact before the lead leaves the journey; absent = rule off. */
    inactivityDays?: number | string | null;
    /** Months after discharge before the person shows in "Quem pode voltar"; 0 = off, absent = default. */
    returnMonths?: number | string | null;
    /** The organization's own exit reasons ("Não agendou"); absent = the preset's. */
    lossReasons?: readonly unknown[] | null;
    /** The organization's own end-of-care reasons ("Encerrado"); absent = the preset's. */
    endReasons?: readonly unknown[] | null;
}

export interface StoredLeadFunnelSettings {
    preset: LeadFunnelPresetId;
    labels: Record<string, string>;
    contactModel?: LeadContactModel;
    inactivityDays?: number;
    returnMonths?: number;
    lossReasons?: string[];
    endReasons?: string[];
}

/** Bounds for the reason lists edited in Configurações → Funil. */
export const LEAD_REASON_LIMITS = { items: 30, length: 60 } as const;

/**
 * A reason list typed by the organization: trimmed, no repeats, bounded, and
 * always ending with "Outro" so a move never lacks a valid reason. Null when
 * empty or equal to the preset's list (then the preset's list is used).
 */
export function cleanLeadReasons(input: unknown, preset: readonly string[]): string[] | null {
    if (!Array.isArray(input)) return null;
    const seen = new Set<string>();
    const list: string[] = [];
    for (const item of input) {
        const value = cleanLabel(typeof item === 'string' ? item : '').slice(0, LEAD_REASON_LIMITS.length);
        const key = value.toLowerCase();
        if (!value || seen.has(key) || key === LEAD_LOSS_REASON_OTHER.toLowerCase()) continue;
        seen.add(key);
        list.push(value);
        if (list.length >= LEAD_REASON_LIMITS.items - 1) break;
    }
    if (!list.length) return null;
    list.push(LEAD_LOSS_REASON_OTHER);
    return list.join('\n') === preset.join('\n') ? null : list;
}

/** Choices for the "no answer" rule, in days. */
export const LEAD_INACTIVITY_DAY_OPTIONS = [2, 3, 5, 7, 10, 14, 21, 30] as const;
/** Exit reason the "no answer" rule records, when the funnel offers it. */
export const LEAD_LOSS_REASON_NO_ANSWER = 'Sem resposta' as const;
/** Choices for "Quem pode voltar", in months after discharge. */
export const LEAD_RETURN_MONTH_OPTIONS = [1, 2, 3, 6, 12] as const;
export const DEFAULT_LEAD_RETURN_MONTHS = 3;

export interface LeadFunnel {
    preset: LeadFunnelPresetId;
    contactModel: LeadContactModel;
    stages: readonly LeadStage[];
    lossReasons: readonly string[];
    /** Reasons for the closed stage ("Encerrado / alta"); empty when the funnel has none. */
    endReasons: readonly string[];
    /** Days without an answer before the lead leaves the journey; null = rule off. */
    inactivityDays: number | null;
    /** Months after discharge before the person can be invited back; null = off. */
    returnMonths: number | null;
}

const isPresetId = (value: unknown): value is LeadFunnelPresetId =>
    typeof value === 'string' && (LEAD_FUNNEL_PRESETS as readonly string[]).includes(value);

const cleanLabel = (value: unknown): string => {
    if (typeof value !== 'string') return '';
    return value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, LEAD_STAGE_LABEL_MAX_LENGTH);
};

/**
 * Normalize untrusted settings: known preset, labels only for that preset's
 * keys, trimmed, and dropped when equal to the preset label.
 */
export function sanitizeLeadFunnelSettings(input: unknown): StoredLeadFunnelSettings {
    const raw = (input && typeof input === 'object' && !Array.isArray(input) ? input : {}) as LeadFunnelSettings;
    const preset = isPresetId(raw.preset) ? raw.preset : DEFAULT_LEAD_FUNNEL_PRESET;
    const source = raw.labels && typeof raw.labels === 'object' && !Array.isArray(raw.labels) ? raw.labels : {};
    const labels: Record<string, string> = {};
    for (const stage of LEAD_FUNNEL_PRESET_DEFINITIONS[preset].stages) {
        if (!Object.prototype.hasOwnProperty.call(source, stage.key)) continue;
        const value = cleanLabel((source as Record<string, unknown>)[stage.key]);
        if (value && value !== stage.label) labels[stage.key] = value;
    }
    const stored: StoredLeadFunnelSettings = { preset, labels };
    const model = raw.contactModel;
    if (typeof model === 'string' && (LEAD_CONTACT_MODELS as readonly string[]).includes(model)
        && model !== LEAD_FUNNEL_PRESET_DEFINITIONS[preset].contactModel) {
        stored.contactModel = model as LeadContactModel;
    }
    const days = Number(raw.inactivityDays);
    if ((LEAD_INACTIVITY_DAY_OPTIONS as readonly number[]).includes(days)) stored.inactivityDays = days;
    if (raw.returnMonths !== undefined && raw.returnMonths !== null && raw.returnMonths !== '') {
        const months = Number(raw.returnMonths);
        if (months === 0 || (LEAD_RETURN_MONTH_OPTIONS as readonly number[]).includes(months)) stored.returnMonths = months;
    }
    const definition = LEAD_FUNNEL_PRESET_DEFINITIONS[preset];
    const lossReasons = cleanLeadReasons(raw.lossReasons, definition.lossReasons);
    if (lossReasons) stored.lossReasons = lossReasons;
    if (definition.stages.some((stage) => stage.kind === 'closed')) {
        const endReasons = cleanLeadReasons(raw.endReasons, definition.endReasons ?? []);
        if (endReasons) stored.endReasons = endReasons;
    }
    return stored;
}

export function resolveLeadFunnel(settings?: unknown): LeadFunnel {
    const { preset, labels, contactModel, inactivityDays, returnMonths, lossReasons, endReasons } = sanitizeLeadFunnelSettings(settings);
    const definition = LEAD_FUNNEL_PRESET_DEFINITIONS[preset];
    const stages = definition.stages.map((stage) =>
        Object.freeze({ ...stage, label: labels[stage.key] || stage.label }));
    return Object.freeze({ preset, contactModel: contactModel || definition.contactModel, stages: Object.freeze(stages), lossReasons: Object.freeze(lossReasons ?? [...definition.lossReasons]), endReasons: Object.freeze(endReasons ?? [...(definition.endReasons ?? [])]), inactivityDays: inactivityDays ?? null,
        returnMonths: returnMonths === 0 ? null : returnMonths ?? DEFAULT_LEAD_RETURN_MONTHS });
}

export const DEFAULT_LEAD_FUNNEL: LeadFunnel = resolveLeadFunnel(null);

/** True when `status` is a column of this funnel (a valid move target). */
export function isLeadStageKey(funnel: LeadFunnel, status: unknown): status is string {
    return typeof status === 'string' && funnel.stages.some((stage) => stage.key === status);
}

/**
 * Column that shows a lead. Aliases map to their replacement; any other value
 * the funnel does not know (blank, or a step of another preset) shows in the
 * first column so no lead disappears from the board.
 */
export function leadStageKeyFor(funnel: LeadFunnel, status: string | null | undefined): string {
    const value = status ? LEAD_STATUS_ALIASES[status] || status : '';
    return isLeadStageKey(funnel, value) ? value : funnel.stages[0].key;
}

export function leadStageLabel(funnel: LeadFunnel, status: string | null | undefined): string {
    const key = leadStageKeyFor(funnel, status);
    return funnel.stages.find((stage) => stage.key === key)?.label || key;
}

/** Group leads by column, preserving input order inside each column. */
export function groupLeadsByStage<T extends { status?: string | null }>(funnel: LeadFunnel, leads: readonly T[]): Record<string, T[]> {
    const columns: Record<string, T[]> = {};
    for (const stage of funnel.stages) columns[stage.key] = [];
    for (const lead of leads) columns[leadStageKeyFor(funnel, lead.status)].push(lead);
    return columns;
}

// ── Lead identity rules by contact model ──────────────────────────────────

export interface LeadIdentityFields {
    company?: string | null;
    contact_name?: string | null;
    email?: string | null;
    phone?: string | null;
}

const filled = (value: unknown) => typeof value === 'string' && value.trim().length > 0;

/**
 * Missing required fields for a lead, as Portuguese field names. `partial`
 * checks only fields present in the input (updates).
 */
export function missingLeadFields(model: LeadContactModel, lead: LeadIdentityFields, partial = false): string[] {
    const required: Array<[keyof LeadIdentityFields, string]> = model === 'person'
        ? [['contact_name', 'Nome'], ['phone', 'Telefone/WhatsApp']]
        : [['company', 'Empresa'], ['contact_name', 'Nome do contato'], ['email', 'E-mail']];
    return required
        .filter(([key]) => !partial || Object.prototype.hasOwnProperty.call(lead, key))
        .filter(([key]) => !filled(lead[key]))
        .map(([, label]) => label);
}

/**
 * `leads.company` is NOT NULL in the schema. For an individual without a
 * company, the person's own name is stored there (as the source did for
 * private customers), so existing queries and conversion keep working.
 */
export function leadCompanyFor(model: LeadContactModel, lead: LeadIdentityFields): string | null | undefined {
    if (model === 'person' && !filled(lead.company) && filled(lead.contact_name)) return (lead.contact_name as string).trim();
    return lead.company;
}

/** Stage kind of a column key, or null when unknown. */
export function leadStageKind(funnel: LeadFunnel, status: string): LeadStageKind | null {
    return funnel.stages.find((stage) => stage.key === status)?.kind ?? null;
}

/**
 * Reason to store with a move: only on a lost column, only a reason this
 * funnel offers; anything else clears it (null).
 */
/** The reason kept with a move: exit reasons for the lost stage, end-of-care reasons for the closed one. */
export function lossReasonFor(funnel: LeadFunnel, status: string, reason: unknown): string | null {
    const kind = leadStageKind(funnel, status);
    if ((kind !== 'lost' && kind !== 'closed') || typeof reason !== 'string') return null;
    const clean = reason.trim();
    return (kind === 'lost' ? funnel.lossReasons : funnel.endReasons).includes(clean) ? clean : null;
}

/**
 * The "no answer" rule: which stages it watches and where it sends people.
 * It watches open stages of the arrival phase (before anything is booked)
 * and moves to the funnel's exit with "Sem resposta" (or "Outro" when the
 * funnel has no such reason). Null when the rule is off or the funnel has
 * no exit stage.
 */
export function leadInactivityRule(funnel: LeadFunnel): { days: number; watched: string[]; exitKey: string; reason: string } | null {
    if (!funnel.inactivityDays) return null;
    const exit = funnel.stages.find((stage) => stage.kind === 'lost');
    if (!exit) return null;
    const watched = funnel.stages.filter((stage) => stage.kind === 'open' && (stage.phase ?? 'arrival') === 'arrival').map((stage) => stage.key);
    const reason = funnel.lossReasons.includes(LEAD_LOSS_REASON_NO_ANSWER) ? LEAD_LOSS_REASON_NO_ANSWER : LEAD_LOSS_REASON_OTHER;
    return { days: funnel.inactivityDays, watched, exitKey: exit.key, reason };
}

/**
 * True when the team (person or assistant) wrote last and the contact has
 * not answered for the rule's days. A conversation whose contact wrote last
 * is waiting on the team, never on the contact.
 */
export function isWaitingTooLongForContact(last: { senderType: string; createdAt: string } | null, days: number, now = Date.now()): boolean {
    if (!last || (last.senderType !== 'human' && last.senderType !== 'agent')) return false;
    const at = Date.parse(last.createdAt);
    return Number.isFinite(at) && now - at >= days * 86_400_000;
}
