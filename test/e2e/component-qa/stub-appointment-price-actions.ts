const key = 'synthetic-appointment-price';
export async function getAppointmentPrice() {
    if (sessionStorage.getItem('synthetic-price-read-fail')) return { success: false as const, error: 'Falha de leitura.' };
    const saved = sessionStorage.getItem(key);
    const parsed = saved ? JSON.parse(saved) : null;
    return { success: true as const, value: { serviceId: 'consult', patientId: 'fixture-patient', saved: parsed, latestRevision: parsed?.revision ?? null, needsReview: false, options: [
        { key: 'particular', label: 'Particular', amountCents: 15000, clinicSessionPriceCents: null }, { key: 'plan:a', label: 'Plano A', amountCents: 9000, clinicSessionPriceCents: 7000 },
    ] } };
}
export async function recordAppointmentPrice(_id: string, keyValue: string, amountCents: number, clinicSessionPriceCents: number | null, revision: number | null, _serviceId: string, _patientId: string) {
    if (sessionStorage.getItem('synthetic-price-write-fail')) return { success: false as const, error: 'Valor alterado. Atualize os dados.' };
    const saved = { revision: (revision ?? 0) + 1, label: keyValue === 'particular' ? 'Particular' : 'Plano A', amountCents, clinicSessionPriceCents };
    sessionStorage.setItem(key, JSON.stringify(saved));
    return { success: true as const, value: null };
}
