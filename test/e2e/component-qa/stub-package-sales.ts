// Fixture data for component-only QA of prepaid packages; no session, database or server action.
type Result = { success: true } | { success: false; error: string };
const params = () => new URLSearchParams(location.search);
const QR = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

export const usePermissions = () => ({ can: () => params().get('role') !== 'view' });

const sale = (id: string, patch: object) => ({
    id, patientId: 'p1', patientName: 'Pessoa de teste', label: 'Pacote de 10 sessões', amountCents: 90000, status: 'open', pixPayload: '00020126580014BR.GOV.BCB.PIX0136clinica@example.test5204000053039865406900.005802BR5913Clinica Teste6009Sao Paulo62070503***6304ABCD',
    qrCodeDataUrl: QR, createdAt: '2027-02-10T15:00:00.000Z', paidAt: null, canceledAt: null, ...patch,
});
const sold: object[] = [sale('s-paid', { status: 'paid', pixPayload: null, qrCodeDataUrl: null, paidAt: '2027-02-02T12:00:00.000Z', createdAt: '2027-02-01T12:00:00.000Z' }), sale('s-open', {})];

export async function listPatientPackages() {
    if (params().get('case') === 'list-error') return { success: false as const, error: 'Não foi possível carregar os pacotes do paciente.' };
    return { success: true as const, sales: params().get('case') === 'empty' ? [] : sold };
}
export async function sellPackage(_patientId: string, label: string, amount: string) {
    if (params().get('case') === 'sell-error') return { success: false as const, error: 'Cadastre a chave Pix, o nome e a cidade da clínica nas configurações de pagamento antes de vender um pacote.' };
    const created = sale(`s-${sold.length}`, { label, amountCents: Math.round(Number(amount.replace(',', '.')) * 100) });
    sold.unshift(created);
    return { success: true as const, sale: created };
}
export async function confirmPackagePayment(): Promise<Result> {
    return params().get('case') === 'confirm-error' ? { success: false, error: 'O valor do crédito não é igual ao valor do pacote. Confira o extrato.' } : { success: true };
}
export async function cancelPackage(): Promise<Result> { return { success: true }; }

export async function getPackageCatalog() {
    return { success: true as const, items: [{ label: 'Pacote de 10 sessões', amountCents: 90000 }, { label: 'Pacote de 5 sessões', amountCents: 50000 }] };
}
export async function savePackageCatalog(items: Array<{ label: string; amount: string }>) {
    if (params().get('case') === 'catalog-error') return { success: false as const, error: 'Há dois pacotes com o nome "Pacote".' };
    return { success: true as const, items: items.map((item) => ({ label: item.label, amountCents: Math.round(Number(item.amount.replace(',', '.')) * 100) })) };
}
export type SendPackagePixResult = { ok: true; mode: 'crm' } | { ok: true; mode: 'manual'; url: string; notice: string } | { ok: false; message: string };
export async function sendPackagePix(): Promise<SendPackagePixResult> {
    const mode = params().get('case');
    if (mode === 'send-error') return { ok: false, message: 'Registre antes a autorização de cobranças por WhatsApp, do paciente ou do responsável financeiro.' };
    if (mode === 'send-manual') return { ok: true, mode: 'manual', notice: 'O WhatsApp do CRM não está conectado. Abra o WhatsApp, confira a mensagem e envie por lá.', url: 'https://wa.me/5511999990000?text=Pix' };
    return { ok: true, mode: 'crm' };
}
