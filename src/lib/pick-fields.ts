/**
 * Server actions receive objects straight from the browser. Never pass one to
 * `.update()` / `.insert()` as is: a caller could add columns the form never
 * shows (role, status, organization_id, owner, paid values...).
 */

/** Only the listed keys, and only when the caller sent them. */
export function pickFields<K extends string>(input: unknown, allowed: readonly K[]): Partial<Record<K, unknown>> {
    const out: Partial<Record<K, unknown>> = {};
    if (!input || typeof input !== 'object' || Array.isArray(input)) return out;
    for (const key of allowed) {
        if (Object.prototype.hasOwnProperty.call(input, key)) out[key] = (input as Record<string, unknown>)[key];
    }
    return out;
}

/** Columns a caller may never set: identity, tenant and bookkeeping. */
export const PROTECTED_COLUMNS = [
    'id', 'organization_id', 'created_at', 'updated_at', 'created_by', 'user_id',
] as const;

/** Everything the caller sent except the protected columns (and any extra ones listed). */
export function withoutProtected<T extends object>(input: T | null | undefined, extra: readonly string[] = []): Partial<T> {
    if (!input || typeof input !== 'object' || Array.isArray(input)) return {};
    const blocked = new Set<string>([...PROTECTED_COLUMNS, ...extra]);
    return Object.fromEntries(Object.entries(input).filter(([key]) => !blocked.has(key))) as Partial<T>;
}
