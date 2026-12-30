import { SCHEDULING_SETTINGS_KEY, sanitizeSchedulingSettings } from '@/config/scheduling';
import { createAdminClient } from '@/lib/supabase/admin';
import { FinancialGuardianService } from '@/services/FinancialGuardianService';

export type LedgerMethod = 'pix_charge' | 'manual' | 'credit' | 'refund' | 'health_plan';
export type LedgerRow = {
    kind: 'payment' | 'refund'; occurredAt: string; appointmentId: string; patientId: string | null; patientName: string;
    serviceName: string; professionalName: string; startsAt: string; amountCents: number | null;
    /** Financial guardian of the patient (who is billed), when enabled. */
    guardianName: string | null;
    method: LedgerMethod; chargeId: string | null; reference: string | null;
};
export type LedgerTotals = { pixCents: number; planCents: number; manualCents: number; creditCents: number; refundedCents: number; unrecordedCount: number };
export type PaymentLedger = { from: string; to: string; patientId: string | null; rows: LedgerRow[]; totals: LedgerTotals; timeZone: string };

const DAY = /^\d{4}-\d{2}-\d{2}$/;
const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const METHODS: readonly string[] = ['pix_charge', 'manual', 'credit', 'refund', 'health_plan'];
export const LEDGER_LIMIT = 5000;
// Calendar days follow the clinic's time zone; the scheduling setting is read by the caller.
const OFFSET = new Map<string, string>();

function validDay(value: unknown): value is string {
    if (typeof value !== 'string' || !DAY.test(value)) return false;
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

/** First instant of a calendar day in a time zone, as ISO. */
export function startOfDay(day: string, timeZone: string): string {
    const guess = new Date(`${day}T12:00:00.000Z`);
    const key = `${timeZone}:${day}`;
    let offset = OFFSET.get(key);
    if (!offset) {
        const parts = new Intl.DateTimeFormat('en-US', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' })
            .formatToParts(guess);
        const get = (type: string) => Number(parts.find((part) => part.type === type)?.value);
        const local = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'));
        offset = String(local - guess.getTime());
        OFFSET.set(key, offset);
    }
    return new Date(Date.parse(`${day}T00:00:00.000Z`) - Number(offset)).toISOString();
}

function addDays(day: string, days: number): string {
    return new Date(Date.parse(`${day}T00:00:00.000Z`) + days * 86_400_000).toISOString().slice(0, 10);
}

export function summarizeLedger(rows: LedgerRow[]): LedgerTotals {
    const totals: LedgerTotals = { pixCents: 0, planCents: 0, manualCents: 0, creditCents: 0, refundedCents: 0, unrecordedCount: 0 };
    for (const row of rows) {
        if (row.amountCents === null) { totals.unrecordedCount += 1; continue; }
        if (row.kind === 'refund') totals.refundedCents += row.amountCents;
        else if (row.method === 'pix_charge') totals.pixCents += row.amountCents;
        else if (row.method === 'health_plan') totals.planCents += row.amountCents;
        else if (row.method === 'credit') totals.creditCents += row.amountCents;
        else totals.manualCents += row.amountCents;
    }
    return totals;
}

/** Server-only, tenant-scoped. The caller must enforce billing:view. */
export class PaymentLedgerService {
    static async timeZone(organizationId: string): Promise<string> {
        const { data, error } = await createAdminClient().from('app_settings').select('value')
            .eq('organization_id', organizationId).eq('key', SCHEDULING_SETTINGS_KEY).maybeSingle();
        if (error) throw new Error('PAYMENT_LEDGER_UNAVAILABLE');
        return sanitizeSchedulingSettings(data?.value).timeZone;
    }


    static async report(organizationId: string, input: { from: unknown; to: unknown; patientId?: unknown }, timeZone: string): Promise<PaymentLedger> {
        if (!validDay(input.from) || !validDay(input.to) || input.from > input.to) throw new Error('PAYMENT_LEDGER_INVALID_RANGE');
        const patientId = input.patientId === undefined || input.patientId === null || input.patientId === '' ? null : input.patientId;
        if (patientId !== null && (typeof patientId !== 'string' || !ID.test(patientId))) throw new Error('PAYMENT_LEDGER_INVALID_PATIENT');
        const { data, error } = await createAdminClient().rpc('list_payment_ledger', {
            p_org: organizationId, p_from: startOfDay(input.from, timeZone), p_to: startOfDay(addDays(input.to, 1), timeZone),
            p_patient: patientId, p_limit: LEDGER_LIMIT + 1,
        });
        if (error) throw new Error(error.message?.includes('INVALID_PAYMENT_LEDGER_RANGE') ? 'PAYMENT_LEDGER_INVALID_RANGE' : 'PAYMENT_LEDGER_UNAVAILABLE');
        if (!Array.isArray(data)) throw new Error('PAYMENT_LEDGER_UNAVAILABLE');
        if (data.length > LEDGER_LIMIT) throw new Error('PAYMENT_LEDGER_TOO_LARGE');
        const rows = (data as Array<Record<string, unknown>>).map((row): LedgerRow => {
            const amount = row.amount_cents === null ? null : Number(row.amount_cents);
            if ((row.kind !== 'payment' && row.kind !== 'refund') || typeof row.method !== 'string' || !METHODS.includes(row.method)
                || typeof row.occurred_at !== 'string' || typeof row.appointment_id !== 'string'
                || (amount !== null && (!Number.isSafeInteger(amount) || amount <= 0))) throw new Error('PAYMENT_LEDGER_INVALID_DATA');
            return {
                kind: row.kind, occurredAt: row.occurred_at, appointmentId: row.appointment_id,
                patientId: typeof row.patient_id === 'string' ? row.patient_id : null, patientName: String(row.patient_name),
                serviceName: String(row.service_name), professionalName: String(row.professional_name), startsAt: String(row.starts_at),
                amountCents: amount, guardianName: null, method: row.method as LedgerMethod,
                chargeId: typeof row.charge_id === 'string' ? row.charge_id : null, reference: typeof row.reference === 'string' ? row.reference : null,
            };
        });
        const guardians = await FinancialGuardianService.namesFor(organizationId, rows.flatMap((row) => row.patientId ? [row.patientId] : []))
            .catch(() => { throw new Error('PAYMENT_LEDGER_UNAVAILABLE'); });
        for (const row of rows) row.guardianName = row.patientId ? guardians.get(row.patientId) ?? null : null;
        return { from: input.from, to: input.to, patientId, rows, totals: summarizeLedger(rows), timeZone };
    }
}

/** A quoted CSV cell that a spreadsheet will not run as a formula. */
export function csvCell(value: string): string {
    const safe = /^[\u0000-\u0020]*[=+\-@]/.test(value) ? `'${value}` : value;
    return `"${safe.replaceAll('"', '""')}"`;
}
const brl = (cents: number) => (cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const LEDGER_METHOD_LABEL: Record<LedgerMethod, string> = {
    pix_charge: 'Pix da cobrança', manual: 'Baixa manual', credit: 'Crédito do paciente', refund: 'Devolução', health_plan: 'Convênio',
};

/** Semicolon-delimited with BOM for Brazilian spreadsheet defaults. Refunds are negative. */
export function paymentLedgerCsv(ledger: PaymentLedger): string {
    const date = new Intl.DateTimeFormat('pt-BR', { timeZone: ledger.timeZone, dateStyle: 'short', timeStyle: 'short' });
    const lines = [['Data', 'Tipo', 'Paciente', 'Responsável financeiro', 'Serviço', 'Profissional', 'Consulta em', 'Forma', 'Valor (R$)', 'Referência'].map(csvCell).join(';')];
    for (const row of ledger.rows) {
        const cells = [
            date.format(new Date(row.occurredAt)), row.kind === 'refund' ? 'Devolução' : 'Pagamento', row.patientName, row.guardianName ?? '', row.serviceName,
            row.professionalName, date.format(new Date(row.startsAt)), LEDGER_METHOD_LABEL[row.method],
            row.reference ?? '',
        ].map(csvCell);
        // The amount is generated here, never typed: a leading minus must stay a number for the accountant's sums.
        cells.splice(8, 0, row.amountCents === null ? csvCell('não registrado') : `"${row.kind === 'refund' ? '-' : ''}${brl(row.amountCents)}"`);
        lines.push(cells.join(';'));
    }
    return `\uFEFF${lines.join('\r\n')}\r\n`;
}
