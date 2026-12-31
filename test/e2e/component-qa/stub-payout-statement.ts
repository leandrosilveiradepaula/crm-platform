// Fixture data for component-only QA of the payout statement; no session, database or server action.
type Result = { success: true } | { success: false; error: string };
const ok = async (): Promise<Result> => ({ success: true });
const params = () => new URLSearchParams(location.search);

export const usePermissions = () => ({ can: () => params().get('role') !== 'view' });

export async function loadPayoutStatement(id: string) {
    if (params().get('case') === 'error') return { success: false as const, error: 'Não foi possível abrir o demonstrativo.' };
    const lines = id === 'old' ? [] : [
        { startsAt: '2027-03-02T13:00:00.000Z', serviceName: 'Psicoterapia', place: 'clinic', baseCents: 15000, percent: 60, amountCents: 9000 },
        { startsAt: '2027-03-03T17:30:00.000Z', serviceName: 'Psicoterapia', place: 'online', baseCents: 15000, percent: 50, amountCents: 7500 },
        { startsAt: '2027-03-04T13:00:00.000Z', serviceName: 'Avaliação', place: 'office', baseCents: null, percent: null, amountCents: null },
    ];
    return { success: true as const, lines, timeZone: 'America/Sao_Paulo' };
}
export const sendPayoutStatement = async (): Promise<Result> => params().get('case') === 'send-error' ? { success: false, error: 'Já passaram 24 horas da última mensagem do profissional.' } : { success: true };
export const clearPayoutGlosa = ok;
export const decidePayoutGlosa = ok;
export const markPayoutPaid = ok;
export const resendPayoutAlert = ok;
export const savePayoutSettings = ok;
export const openPayoutInvoice = async () => ({ success: true as const, url: 'about:blank' });
