import { randomUUID } from 'node:crypto';
import QRCode from 'qrcode';
import { buildPixPayload } from '@/config/pix';
import { isPixRecipientReady, PAYMENT_SETTINGS_KEY, sanitizePaymentSettings } from '@/config/payment';
import { SCHEDULING_SETTINGS_KEY, sanitizeSchedulingSettings } from '@/config/scheduling';
import {
    PACKAGE_CATALOG_KEY, PACKAGE_MAX_OPEN, packagePixText, parsePackageCatalog, parsePackageSale, sanitizePackageCatalog,
    type PackageCatalogItem, type PackageSaleStatus,
} from '@/config/patient-packages';
import { BILLING_SEND_REFUSALS } from '@/lib/finance/billing-send';
import { createAdminClient } from '@/lib/supabase/admin';
import { WhatsAppService } from '@/services/WhatsAppService';
import { PixBankStatementService, type PixOfxMatchResult, type PixOfxReviewReason } from '@/services/PixBankStatementService';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const COLUMNS = 'id,patient_id,label,amount_cents,status,pix_txid,pix_payload,created_at,paid_at,canceled_at';
const OPEN_LIMIT = 200;
const RECENT_LIMIT = 30;
const PATIENT_LIMIT = 20;
const CANDIDATES_PER_SALE = 5;
const CREDITS_LISTED = 900;
const DAY_MS = 86_400_000;
/** The Pix of one sale is not sent again inside this window, so a double click or a colleague does not message the patient twice. */
const RESEND_BLOCK_MS = DAY_MS;

export type PackageSale = {
    id: string;
    patientId: string;
    patientName: string;
    label: string;
    amountCents: number;
    status: PackageSaleStatus;
    /** Copy-and-paste Pix, only while the sale waits for payment. */
    pixPayload: string | null;
    /** QR of that Pix; only where the screen shows it (the patient's record), never in the follow-up list. */
    qrCodeDataUrl: string | null;
    createdAt: string;
    paidAt: string | null;
    canceledAt: string | null;
};

/** A statement credit that could have paid an open sale: same value, not used, arrived on or after the sale. */
export type PackageCandidate = { creditId: string; postedOn: string; reference: string; reviewReasons: PixOfxReviewReason[] };
export type PackageReport = {
    open: Array<PackageSale & { candidates: PackageCandidate[] }>;
    recent: PackageSale[];
    /** More waiting sales than the screen lists. */
    openTruncated: boolean;
    pixRecipientReady: boolean;
    timeZone: string;
    catalog: PackageCatalogItem[];
};

export type SendPackagePixResult =
    | { ok: true; mode: 'crm' }
    | { ok: true; mode: 'manual'; url: string; notice: string }
    | { ok: false; message: string };

type Row = {
    id: string; patient_id: string; label: string; amount_cents: number; status: PackageSaleStatus;
    pix_txid: string; pix_payload: string; created_at: string; paid_at: string | null; canceled_at: string | null;
};

const CREATE_ERRORS: Array<[string, string]> = [
    ['BILLING_ACTOR_NOT_ALLOWED', 'Seu perfil não pode vender pacotes.'],
    ['PACKAGE_SALE_PATIENT_NOT_FOUND', 'Paciente não encontrado.'],
    ['PACKAGE_SALE_TOO_MANY_OPEN', `Este paciente já tem ${PACKAGE_MAX_OPEN} pacotes aguardando pagamento. Conclua ou cancele algum antes.`],
    ['INVALID_PACKAGE_SALE', 'Confira o nome e o valor do pacote.'],
];

function toSale(row: Row, names: Map<string, string>): PackageSale {
    return {
        id: row.id, patientId: row.patient_id, patientName: names.get(row.patient_id) ?? 'Paciente', label: row.label,
        amountCents: Number(row.amount_cents), status: row.status, pixPayload: row.status === 'open' ? row.pix_payload : null,
        qrCodeDataUrl: null, createdAt: row.created_at, paidAt: row.paid_at, canceledAt: row.canceled_at,
    };
}

function validRows(data: unknown): Row[] {
    if (!Array.isArray(data)) throw new Error('PACKAGE_SALES_UNAVAILABLE');
    for (const row of data as Row[]) {
        if (!UUID.test(row.id) || !UUID.test(row.patient_id) || !Number.isSafeInteger(row.amount_cents)
            || !['open', 'paid', 'canceled'].includes(row.status)) throw new Error('PACKAGE_SALES_INVALID');
    }
    return data as Row[];
}

/** Adds the QR code to the sales that still wait for payment. */
async function withQr(sales: PackageSale[]): Promise<PackageSale[]> {
    return Promise.all(sales.map(async (sale) => sale.pixPayload
        ? { ...sale, qrCodeDataUrl: await QRCode.toDataURL(sale.pixPayload, { errorCorrectionLevel: 'M', margin: 1, width: 256 }).catch(() => null) }
        : sale));
}

async function patientNames(organizationId: string, ids: string[]): Promise<Map<string, string>> {
    const names = new Map<string, string>();
    const unique = [...new Set(ids)];
    const db = createAdminClient();
    for (let index = 0; index < unique.length; index += 100) {
        const { data, error } = await db.from('leads').select('id,contact_name,company')
            .eq('organization_id', organizationId).in('id', unique.slice(index, index + 100));
        if (error || !Array.isArray(data)) throw new Error('PACKAGE_SALES_UNAVAILABLE');
        for (const lead of data as Array<{ id: string; contact_name: string | null; company: string | null }>) {
            names.set(lead.id, lead.contact_name?.trim() || lead.company?.trim() || 'Paciente');
        }
    }
    return names;
}

/** Prepaid packages: sold by Finance, paid by Pix, confirmed with the statement, kept as credit of the patient. */
export class PatientPackageService {
    /** Sells a package: stores the sale with its own Pix. Nothing is credited until the statement confirms it. */
    static async create(organizationId: string, userId: string, patientId: unknown, input: { label: unknown; amount: unknown }): Promise<PackageSale> {
        if (typeof patientId !== 'string' || !UUID.test(patientId)) throw new Error('Paciente não encontrado.');
        const parsed = parsePackageSale(input);
        if (!parsed.ok) throw new Error(parsed.error);
        const db = createAdminClient();
        const settings = await db.from('app_settings').select('value')
            .eq('organization_id', organizationId).eq('key', PAYMENT_SETTINGS_KEY).maybeSingle();
        if (settings.error) throw new Error('Não foi possível ler as configurações de pagamento.');
        const recipient = sanitizePaymentSettings(settings.data?.value).monthlyBilling.pixRecipient;
        if (!isPixRecipientReady(recipient)) throw new Error('Cadastre a chave Pix, o nome e a cidade da clínica nas configurações de pagamento antes de vender um pacote.');
        const txid = randomUUID().replaceAll('-', '').slice(0, 25);
        let payload: string;
        try {
            payload = buildPixPayload({ recipient, amountCents: parsed.value.amountCents, txid });
        } catch {
            throw new Error('Os dados do Pix da clínica não são válidos. Confira nas configurações de pagamento.');
        }
        const { data, error } = await db.rpc('create_patient_package_sale', {
            p_org: organizationId, p_patient: patientId, p_label: parsed.value.label, p_amount: parsed.value.amountCents,
            p_txid: txid, p_payload: payload, p_actor: userId,
        });
        if (error || typeof data !== 'string' || !UUID.test(data)) {
            throw new Error(CREATE_ERRORS.find(([code]) => error?.message?.includes(code))?.[1] ?? 'Não foi possível registrar a venda do pacote.');
        }
        const sale = await PatientPackageService.one(organizationId, data);
        if (!sale) throw new Error('Não foi possível registrar a venda do pacote.');
        return (await withQr([sale]))[0];
    }

    /** The sales of one patient, newest first. */
    static async forPatient(organizationId: string, patientId: string): Promise<PackageSale[]> {
        if (!UUID.test(patientId)) throw new Error('PACKAGE_SALES_INVALID_PATIENT');
        const { data, error } = await createAdminClient().from('patient_package_sales').select(COLUMNS)
            .eq('organization_id', organizationId).eq('patient_id', patientId)
            .order('created_at', { ascending: false }).limit(PATIENT_LIMIT);
        if (error) throw new Error('PACKAGE_SALES_UNAVAILABLE');
        const rows = validRows(data);
        const names = await patientNames(organizationId, rows.map((row) => row.patient_id));
        return withQr(rows.map((row) => toSale(row, names)));
    }

    static async one(organizationId: string, saleId: string): Promise<PackageSale | null> {
        if (!UUID.test(saleId)) return null;
        const { data, error } = await createAdminClient().from('patient_package_sales').select(COLUMNS)
            .eq('organization_id', organizationId).eq('id', saleId).maybeSingle();
        if (error) throw new Error('PACKAGE_SALES_UNAVAILABLE');
        if (!data) return null;
        const rows = validRows([data]);
        return toSale(rows[0], await patientNames(organizationId, [rows[0].patient_id]));
    }

    /** Waiting sales with the statement credits that could have paid them, and the latest paid or cancelled ones. */
    static async report(organizationId: string, now = Date.now()): Promise<PackageReport> {
        const db = createAdminClient();
        const [open, recent, settings, scheduling] = await Promise.all([
            db.from('patient_package_sales').select(COLUMNS).eq('organization_id', organizationId).eq('status', 'open')
                .order('created_at', { ascending: true }).limit(OPEN_LIMIT + 1),
            db.from('patient_package_sales').select(COLUMNS).eq('organization_id', organizationId).in('status', ['paid', 'canceled'])
                .order('created_at', { ascending: false }).limit(RECENT_LIMIT),
            db.from('app_settings').select('value').eq('organization_id', organizationId).eq('key', PAYMENT_SETTINGS_KEY).maybeSingle(),
            db.from('app_settings').select('value').eq('organization_id', organizationId).eq('key', SCHEDULING_SETTINGS_KEY).maybeSingle(),
        ]);
        if (open.error || recent.error || settings.error || scheduling.error) throw new Error('PACKAGE_SALES_UNAVAILABLE');
        const openRows = validRows(open.data);
        const recentRows = validRows(recent.data);
        const shownOpen = openRows.slice(0, OPEN_LIMIT);
        const names = await patientNames(organizationId, [...shownOpen, ...recentRows].map((row) => row.patient_id));
        const candidates = await PatientPackageService.candidates(organizationId, shownOpen, now);
        return {
            open: shownOpen.map((row) => ({ ...toSale(row, names), candidates: candidates.get(row.id) ?? [] })),
            recent: recentRows.map((row) => toSale(row, names)),
            openTruncated: openRows.length > OPEN_LIMIT,
            pixRecipientReady: isPixRecipientReady(sanitizePaymentSettings(settings.data?.value).monthlyBilling.pixRecipient),
            timeZone: sanitizeSchedulingSettings(scheduling.data?.value).timeZone,
            catalog: await PatientPackageService.catalog(organizationId),
        };
    }

    /** The packages the clinic sells with a fixed name and amount. Empty when none was registered. */
    static async catalog(organizationId: string): Promise<PackageCatalogItem[]> {
        const { data, error } = await createAdminClient().from('app_settings').select('value')
            .eq('organization_id', organizationId).eq('key', PACKAGE_CATALOG_KEY).maybeSingle();
        if (error) throw new Error('PACKAGE_SALES_UNAVAILABLE');
        return sanitizePackageCatalog(data?.value);
    }

    /** Replaces the whole catalog. It only fills in the sale form; sales already made keep their name and amount. */
    static async saveCatalog(organizationId: string, input: unknown): Promise<PackageCatalogItem[]> {
        const parsed = parsePackageCatalog(input);
        if (!parsed.ok) throw new Error(parsed.error);
        const { error } = await createAdminClient().from('app_settings').upsert({
            organization_id: organizationId, key: PACKAGE_CATALOG_KEY, value: { items: parsed.items }, updated_at: new Date().toISOString(),
        }, { onConflict: 'organization_id,key' });
        if (error) throw new Error('Não foi possível salvar o catálogo de pacotes.');
        return parsed.items;
    }

    /**
     * Sends the Pix of a sale that still waits for payment to who is billed, when a person asks. It needs the recorded
     * WhatsApp billing authorization; without a connection or outside the 24-hour window it returns a reviewed
     * link instead. Sending never confirms anything: only the statement credit does.
     */
    static async sendPix(organizationId: string, userId: string, saleId: unknown, now = Date.now()): Promise<SendPackagePixResult> {
        if (typeof saleId !== 'string' || !UUID.test(saleId)) return { ok: false, message: 'Pacote não encontrado.' };
        const sale = await PatientPackageService.one(organizationId, saleId);
        if (!sale) return { ok: false, message: 'Pacote não encontrado.' };
        if (sale.status !== 'open' || !sale.pixPayload) return { ok: false, message: 'Este pacote não está mais aguardando pagamento. Atualize a tela.' };
        const pixPayload = sale.pixPayload;
        const recent = await createAdminClient().from('omnichannel_messages').select('id')
            .eq('organization_id', organizationId).eq('direction', 'outbound').contains('metadata', { package_sale_id: saleId })
            .gte('created_at', new Date(now - RESEND_BLOCK_MS).toISOString()).limit(1).maybeSingle();
        if (recent.error) return { ok: false, message: 'Não foi possível conferir se o Pix já foi enviado. Nada foi enviado.' };
        if (recent.data) return { ok: false, message: 'O Pix deste pacote já foi enviado nas últimas 24 horas. Confira a conversa do paciente.' };
        const result = await WhatsAppService.sendBillingMessage(organizationId, sale.patientId,
            (contact) => ({ text: packagePixText({ label: sale.label, amountCents: sale.amountCents, pixPayload }, contact), template: null }),
            { userId, metadata: { automation: 'package_pix', package_sale_id: saleId } });
        if (result.ok) return { ok: true, mode: 'crm' };
        const reason = BILLING_SEND_REFUSALS[result.code];
        if (!result.manual) return { ok: false, message: reason };
        return {
            ok: true, mode: 'manual', notice: `${reason} Abra o WhatsApp, confira a mensagem e envie por lá.`,
            url: `https://wa.me/${result.manual.phone}?text=${encodeURIComponent(result.manual.text)}`,
        };
    }

    private static async candidates(organizationId: string, sales: Row[], now: number): Promise<Map<string, PackageCandidate[]>> {
        const found = new Map<string, PackageCandidate[]>();
        if (!sales.length) return found;
        const oldest = Math.min(...sales.map((row) => Date.parse(row.created_at)));
        // One day of margin on each side for the clinic's time zone; the database applies the exact rule.
        const from = new Date(oldest - DAY_MS).toISOString().slice(0, 10);
        const to = new Date(now + DAY_MS).toISOString().slice(0, 10);
        const { data, error } = await createAdminClient().rpc('list_pix_ofx_credits', {
            p_organization_id: organizationId, p_from: from, p_to: to, p_limit: CREDITS_LISTED,
        });
        if (error || !Array.isArray(data)) return found;
        const free = (data as Array<Record<string, unknown>>).filter((row) => row.block_reason === null || row.block_reason === undefined);
        for (const sale of sales) {
            const day = new Date(Date.parse(sale.created_at) - DAY_MS).toISOString().slice(0, 10);
            const list = free.filter((row) => Number(row.amount_cents) === Number(sale.amount_cents) && String(row.posted_on) >= day)
                .slice(0, CANDIDATES_PER_SALE).map((row) => ({
                    creditId: String(row.credit_id), postedOn: String(row.posted_on), reference: String(row.bank_reference ?? ''),
                    reviewReasons: ((row.review_reasons as PixOfxReviewReason[] | null) ?? []),
                }));
            if (list.length) found.set(sale.id, list);
        }
        return found;
    }

    /** The credit paid the package. The database checks value, date, use of the credit and who confirms. */
    static confirm(organizationId: string, userId: string, saleId: unknown, creditId: unknown, acknowledged: unknown = []): Promise<PixOfxMatchResult> {
        return PixBankStatementService.confirmPackageSale(organizationId, userId, creditId, saleId, acknowledged);
    }

    /** Only a sale still waiting for payment can be cancelled. */
    static async cancel(organizationId: string, userId: string, saleId: unknown): Promise<boolean> {
        if (typeof saleId !== 'string' || !UUID.test(saleId)) return false;
        const { data, error } = await createAdminClient().rpc('cancel_patient_package_sale', {
            p_org: organizationId, p_sale: saleId, p_actor: userId,
        });
        if (error) {
            if (error.message?.includes('BILLING_ACTOR_NOT_ALLOWED')) throw new Error('Seu perfil não pode cancelar pacotes.');
            throw new Error('Não foi possível cancelar o pacote.');
        }
        return data === true;
    }
}
