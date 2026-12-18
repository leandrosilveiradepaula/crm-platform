/**
 * Small in-memory cache with an expiry and a size limit (the oldest entry
 * leaves first). Per server instance: it only spares repeated work, nothing
 * depends on it being shared.
 */
export interface TtlCache<V> {
    get(key: string, now?: number): V | undefined;
    set(key: string, value: V, now?: number): void;
    delete(key: string): void;
    readonly size: number;
}

export function createTtlCache<V>(options: { ttlMs: number; maxEntries: number }): TtlCache<V> {
    const entries = new Map<string, { value: V; expires: number }>();
    return {
        get(key, now = Date.now()) {
            const entry = entries.get(key);
            if (!entry) return undefined;
            if (entry.expires <= now) { entries.delete(key); return undefined; }
            return entry.value;
        },
        set(key, value, now = Date.now()) {
            entries.delete(key);
            entries.set(key, { value, expires: now + options.ttlMs });
            while (entries.size > options.maxEntries) {
                const oldest = entries.keys().next();
                if (oldest.done) break;
                entries.delete(oldest.value);
            }
        },
        delete(key) { entries.delete(key); },
        get size() { return entries.size; },
    };
}
