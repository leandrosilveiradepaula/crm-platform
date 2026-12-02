/**
 * Temperature and tags of a person in the journey: how warm the contact is
 * (quente, morno, frio) and short free labels the team uses to group people
 * (Convênio, Online, Infantil...). Stored in `leads.temperature` and
 * `leads.tags`.
 */

export const LEAD_TEMPERATURES = ['hot', 'warm', 'cold'] as const;
export type LeadTemperature = typeof LEAD_TEMPERATURES[number];

export const LEAD_TEMPERATURE_LABELS: Readonly<Record<LeadTemperature, string>> = Object.freeze({
    hot: 'Quente',
    warm: 'Morno',
    cold: 'Frio',
});

export const LEAD_TEMPERATURE_HINTS: Readonly<Record<LeadTemperature, string>> = Object.freeze({
    hot: 'Quer começar logo',
    warm: 'Interessado, ainda decidindo',
    cold: 'Pouco interesse ou sem resposta',
});

export const LEAD_TAG_LIMITS = Object.freeze({ length: 24, count: 8 });

/** Labels offered before the team creates its own. */
export const SUGGESTED_LEAD_TAGS: readonly string[] = Object.freeze(['Particular', 'Convênio', 'Online', 'Presencial', 'Retorno', 'Indicação']);

export function isLeadTemperature(value: unknown): value is LeadTemperature {
    return typeof value === 'string' && (LEAD_TEMPERATURES as readonly string[]).includes(value);
}

export function sanitizeLeadTemperature(value: unknown): LeadTemperature | null {
    return isLeadTemperature(value) ? value : null;
}

/** One tag: single spaces, trimmed, at most the length limit; empty when nothing is left. */
export function cleanLeadTag(value: unknown): string {
    if (typeof value !== 'string') return '';
    return value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, LEAD_TAG_LIMITS.length).trim();
}

const tagKey = (tag: string) => tag.toLocaleLowerCase('pt-BR');

/** Clean list: no empty or repeated tags (ignoring case), at most the count limit. */
export function sanitizeLeadTags(input: unknown): string[] {
    if (!Array.isArray(input)) return [];
    const seen = new Set<string>();
    const result: string[] = [];
    for (const raw of input) {
        const tag = cleanLeadTag(raw);
        if (!tag || seen.has(tagKey(tag))) continue;
        seen.add(tagKey(tag));
        result.push(tag);
        if (result.length >= LEAD_TAG_LIMITS.count) break;
    }
    return result;
}

export function leadTagsOf(lead: { tags?: unknown }): string[] {
    return sanitizeLeadTags(lead.tags);
}

export function hasLeadTag(lead: { tags?: unknown }, tag: string): boolean {
    const key = tagKey(tag);
    return leadTagsOf(lead).some((item) => tagKey(item) === key);
}

export function addLeadTag(tags: unknown, tag: unknown): string[] {
    return sanitizeLeadTags([...sanitizeLeadTags(tags), tag]);
}

export function removeLeadTag(tags: unknown, tag: string): string[] {
    const key = tagKey(tag);
    return sanitizeLeadTags(tags).filter((item) => tagKey(item) !== key);
}

/** Tags in use, most used first, then the suggestions not used yet. */
export function leadTagOptions(leads: { tags?: unknown }[], suggestions: readonly string[] = SUGGESTED_LEAD_TAGS): string[] {
    const counts = new Map<string, { tag: string; count: number }>();
    for (const lead of leads) {
        for (const tag of leadTagsOf(lead)) {
            const current = counts.get(tagKey(tag));
            if (current) current.count += 1; else counts.set(tagKey(tag), { tag, count: 1 });
        }
    }
    const used = Array.from(counts.values()).sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, 'pt-BR')).map((item) => item.tag);
    return [...used, ...suggestions.filter((tag) => !counts.has(tagKey(tag)))];
}

/** Filters of the journey list: 'all', a temperature or 'none'; 'all' or one tag. */
export function matchesLeadQualifiers(lead: { temperature?: unknown; tags?: unknown }, filters: { temperature: string; tag: string }): boolean {
    if (filters.temperature !== 'all') {
        const temperature = sanitizeLeadTemperature(lead.temperature);
        if (filters.temperature === 'none' ? temperature !== null : temperature !== filters.temperature) return false;
    }
    return filters.tag === 'all' || hasLeadTag(lead, filters.tag);
}

/** A bulk change chosen in the journey list. */
export type LeadBulkChange =
    | { kind: 'stage'; status: string }
    | { kind: 'owner'; ownerId: string | null }
    | { kind: 'temperature'; temperature: LeadTemperature | null }
    | { kind: 'tag'; tag: string };

export const LEAD_BULK_LIMIT = 100;
