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

/** Open stages are worked on; won and lost close the lead. */
export type LeadStageKind = 'open' | 'won' | 'lost';

export interface LeadStage {
    /** Stored `leads.status` value. */
    key: string;
    label: string;
    description: string;
    tone: LeadStageTone;
    kind: LeadStageKind;
}

export interface LeadFunnelPreset {
    id: LeadFunnelPresetId;
    name: string;
    description: string;
    stages: readonly LeadStage[];
}

/** Stored values every preset understands. */
export const LEAD_STATUS_NEW = 'Novo' as const;
export const LEAD_STATUS_CONTACTED = 'Em Contato' as const;
export const LEAD_STATUS_QUALIFIED = 'Qualificado' as const;
export const LEAD_STATUS_CONVERTED = 'Convertido' as const;
export const LEAD_STATUS_LOST = 'Perdido' as const;
export const LEAD_STATUS_APPOINTMENT_SCHEDULED = 'Consulta agendada' as const;
export const LEAD_STATUS_APPOINTMENT_DONE = 'Consulta realizada' as const;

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
    stages: freezeStages([
        { key: LEAD_STATUS_NEW, label: 'Novo', description: 'Acabou de chegar, ainda sem contato.', tone: 'new', kind: 'open' },
        { key: LEAD_STATUS_CONTACTED, label: 'Em contato', description: 'Primeira conversa em andamento.', tone: 'qualification', kind: 'open' },
        { key: LEAD_STATUS_QUALIFIED, label: 'Qualificado', description: 'Tem interesse e perfil para comprar.', tone: 'proposal', kind: 'open' },
        { key: LEAD_STATUS_CONVERTED, label: 'Convertido', description: 'Virou cliente ou oportunidade.', tone: 'won', kind: 'won' },
        { key: LEAD_STATUS_LOST, label: 'Perdido', description: 'Não seguiu ou não tem perfil.', tone: 'lost', kind: 'lost' },
    ]),
});

/**
 * Clinics that sell psychological care: leads arrive from social media
 * campaigns, a WhatsApp conversation books the first appointment, and the
 * lead closes when the person starts care. Commercial journey only: no
 * clinical record or health data belongs to these stages.
 */
const PSYCHOLOGY_CLINIC: LeadFunnelPreset = Object.freeze({
    id: 'psychology_clinic',
    name: 'Clínica de psicologia',
    description: 'Do lead da campanha até o paciente que fecha o atendimento, com consulta agendada no meio.',
    stages: freezeStages([
        { key: LEAD_STATUS_NEW, label: 'Novo lead', description: 'Chegou pela campanha e ainda não foi atendido.', tone: 'new', kind: 'open' },
        { key: LEAD_STATUS_CONTACTED, label: 'Em conversa', description: 'Atendimento em andamento, por exemplo no WhatsApp.', tone: 'qualification', kind: 'open' },
        { key: LEAD_STATUS_APPOINTMENT_SCHEDULED, label: 'Consulta agendada', description: 'Primeira consulta marcada.', tone: 'proposal', kind: 'open' },
        { key: LEAD_STATUS_APPOINTMENT_DONE, label: 'Consulta realizada', description: 'Fez a primeira consulta; falta fechar o atendimento.', tone: 'negotiation', kind: 'open' },
        { key: LEAD_STATUS_CONVERTED, label: 'Paciente fechado', description: 'Contratou o atendimento.', tone: 'won', kind: 'won' },
        { key: LEAD_STATUS_LOST, label: 'Não seguiu', description: 'Desistiu, não respondeu ou não tem perfil.', tone: 'lost', kind: 'lost' },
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
}

export interface StoredLeadFunnelSettings {
    preset: LeadFunnelPresetId;
    labels: Record<string, string>;
}

export interface LeadFunnel {
    preset: LeadFunnelPresetId;
    stages: readonly LeadStage[];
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
    return { preset, labels };
}

export function resolveLeadFunnel(settings?: unknown): LeadFunnel {
    const { preset, labels } = sanitizeLeadFunnelSettings(settings);
    const stages = LEAD_FUNNEL_PRESET_DEFINITIONS[preset].stages.map((stage) =>
        Object.freeze({ ...stage, label: labels[stage.key] || stage.label }));
    return Object.freeze({ preset, stages: Object.freeze(stages) });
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
