const key = 'synthetic-appointment-price';
export async function getAppointmentPrice() {
    if (sessionStorage.getItem('synthetic-price-read-fail')) return { success: false as const, error: 'Falha de leitura.' };
    const saved = sessionStorage.getItem(key);
    const parsed = saved ? JSON.parse(saved) : null;
    return { success: true as const, value: { serviceId: 'consult', patientId: 'fixture-patient', saved: parsed, latestRevision: parsed?.revision ?? null, needsReview: false, options: [
        { key: 'particular', label: 'Particular', amountCents: 15000 }, { key: 'plan:a', label: 'Plano A', amountCents: 9000 },
    ] } };
}
export async function recordAppointmentPrice(_id: string, keyValue: string, amountCents: number, revision: number | null) {
    if (sessionStorage.getItem('synthetic-price-write-fail')) return { success: false as const, error: 'Valor alterado. Atualize os dados.' };
    const saved = { revision: (revision ?? 0) + 1, label: keyValue === 'particular' ? 'Particular' : 'Plano A', amountCents };
    sessionStorage.setItem(key, JSON.stringify(saved));
    return { success: true as const, value: null };
}
