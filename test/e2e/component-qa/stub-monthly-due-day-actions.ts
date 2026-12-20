// Synthetic, per-browser-session fixture. No server or external data is used.
const key = (leadId: string) => `synthetic-due-day:${leadId}`;

export async function getMonthlyDueDay(leadId: string) {
    if (sessionStorage.getItem('synthetic-fail-read') === 'true') return { success: false as const, error: 'Falha sintética de leitura.' };
    const value = sessionStorage.getItem(key(leadId));
    return { success: true as const, value: value === null || value === '' ? null : Number(value), canEdit: true, defaultDay: 5 };
}

export async function saveMonthlyDueDay(leadId: string, value: number | null) {
    if (sessionStorage.getItem('synthetic-fail-write') === 'true') return { success: false as const, error: 'Falha sintética de gravação.' };
    sessionStorage.setItem(key(leadId), value === null ? '' : String(value));
    return { success: true as const };
}

export async function savePlanWeekday() { return { success: true as const }; }
