import { SCHEDULING_SETTINGS_KEY, sanitizeSchedulingSettings } from '@/config/scheduling';
import { createAdminClient } from '@/lib/supabase/admin';

const MAX_REPORT_ROWS = 5000;
const MAX_RANGE_DAYS = 366;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/;

export type PixReconciliationStatus = 'all' | 'open' | 'paid';
export type PixReconciliationFilters = { from: string; to: string; status: PixReconciliationStatus };
export type PixReconciliationQuery = { from?: unknown; to?: unknown; status?: unknown };

export type PixReconciliationRow = {
    id: string;
    patientId: string;
    patientName: string;
    amountCents: number;
    dueOn: string;
    txid: string;
    /** A replaced code still works at the bank, so it can still be matched and confirmed. */
    status: 'open' | 'paid' | 'replaced';
    createdVia: 'manual' | 'automatic' | 'bank';
    createdAt: string;
    createdBy: string;
    confirmedAt: string | null;
    confirmedBy: string | null;
    appointmentCount: number;
};

export type PixReconciliationSummary = {
    count: number;
    amountCents: number;
    openCount: number;
    openAmountCents: number;
    confirmedCount: number;
    confirmedAmountCents: number;
};

export type PixReconciliationReport = {
    filters: PixReconciliationFilters;
    timeZone: string;
    preparedAt: string;
    rows: PixReconciliationRow[];
    summary: PixReconciliationSummary;
};

type RawCharge = {
    id: unknown;
    patient_id: unknown;
    amount_cents: unknown;
    due_on: unknown;
    pix_txid: unknown;
    status: unknown;
    created_via: unknown;
    created_at: unknown;
    created_by: unknown;
    paid_at: unknown;
    paid_by: unknown;
    appointment_ids: unknown;
};

function validDate(value: unknown): value is string {
    if (typeof value !== 'string' || !DATE.test(value)) return false;
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

function validTime(value: unknown): value is string {
    return typeof value === 'string' && ISO_TIME.test(value) && Number.isFinite(Date.parse(value));
}

function clinicToday(timeZone: string, now: number): string {
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
    }).formatToParts(new Date(now));
    const part = (type: string) => parts.find((value) => value.type === type)?.value ?? '';
    return `${part('year')}-${part('month')}-${part('day')}`;
}

function defaults(timeZone: string, now: number): PixReconciliationFilters {
    const today = clinicToday(timeZone, now);
    return { from: `${today.slice(0, 7)}-01`, to: today, status: 'all' };
}

function oneQueryValue(value: unknown): string | undefined {
    if (value === undefined) return undefined;
    if (typeof value !== 'string') throw new Error('PIX_RECONCILIATION_INVALID_FILTERS');
    return value;
}

function normalizeFilters(query: PixReconciliationQuery, fallback: PixReconciliationFilters): PixReconciliationFilters {
    const from = oneQueryValue(query.from);
    const to = oneQueryValue(query.to);
    const status = oneQueryValue(query.status) ?? 'all';
    if (!['all', 'open', 'paid'].includes(status)) throw new Error('PIX_RECONCILIATION_INVALID_FILTERS');
    if (from === undefined && to === undefined) return { ...fallback, status: status as PixReconciliationStatus };
    if (!validDate(from) || !validDate(to) || from > to) throw new Error('PIX_RECONCILIATION_INVALID_FILTERS');
    const spanDays = (Date.parse(`${to}T00:00:00.000Z`) - Date.parse(`${from}T00:00:00.000Z`)) / 86_400_000;
    if (spanDays > MAX_RANGE_DAYS) throw new Error('PIX_RECONCILIATION_INVALID_RANGE');
    return { from, to, status: status as PixReconciliationStatus };
}

function amount(value: unknown): number {
    const parsed = Number(value);
    if (!Number.isSafeInteger(parsed) || parsed < 1) throw new Error('PIX_RECONCILIATION_INVALID_DATA');
    return parsed;
}

/** Read-only organization-scoped report. Callers must enforce billing:view. */
export class PixReconciliationService {
    static async report(organizationId: string, query: PixReconciliationQuery = {}, now = Date.now()): Promise<PixReconciliationReport> {
        const db = createAdminClient();
        const { data: settings, error: settingsError } = await db.from('app_settings')
            .select('value').eq('organization_id', organizationId).eq('key', SCHEDULING_SETTINGS_KEY).maybeSingle();
        if (settingsError) throw new Error('PIX_RECONCILIATION_UNAVAILABLE');
        const timeZone = sanitizeSchedulingSettings(settings?.value).timeZone;
        const filters = normalizeFilters(query, defaults(timeZone, now));

        const { data, error } = await db.from('monthly_billing_charges')
            .select('id,patient_id,amount_cents,due_on,pix_txid,status,created_via,created_at,created_by,paid_at,paid_by,appointment_ids')
            .eq('organization_id', organizationId)
            .gte('due_on', filters.from).lte('due_on', filters.to)
            .order('due_on', { ascending: false }).order('created_at', { ascending: false }).order('id', { ascending: false })
            .limit(MAX_REPORT_ROWS + 1);
        if (error || !Array.isArray(data)) throw new Error('PIX_RECONCILIATION_UNAVAILABLE');
        if (data.length > MAX_REPORT_ROWS) throw new Error('PIX_RECONCILIATION_TOO_LARGE');

        const rawRows = data as RawCharge[];
        const patientIds = new Set<string>();
        const actorIds = new Set<string>();
        for (const row of rawRows) {
            if (typeof row.id !== 'string' || !UUID.test(row.id)
                || typeof row.patient_id !== 'string' || !UUID.test(row.patient_id)
                || !validDate(row.due_on)
                || typeof row.pix_txid !== 'string' || !/^[A-Za-z0-9]{1,25}$/.test(row.pix_txid)
                || !['open', 'paid', 'replaced'].includes(row.status as string)
                || !['manual', 'automatic', 'bank'].includes(row.created_via as string)
                || !validTime(row.created_at)
                || (row.created_by !== null && (typeof row.created_by !== 'string' || !UUID.test(row.created_by)))
                || (row.paid_by !== null && (typeof row.paid_by !== 'string' || !UUID.test(row.paid_by)))
                || (row.paid_at !== null && !validTime(row.paid_at))
                || !Array.isArray(row.appointment_ids)
                || row.appointment_ids.length < 1 || row.appointment_ids.length > 5000
                || row.appointment_ids.some((id) => typeof id !== 'string' || !UUID.test(id))
                || new Set(row.appointment_ids).size !== row.appointment_ids.length) {
                throw new Error('PIX_RECONCILIATION_INVALID_DATA');
            }
            if (row.status === 'paid' ? row.paid_by === null || row.paid_at === null : row.paid_by !== null || row.paid_at !== null) {
                throw new Error('PIX_RECONCILIATION_INVALID_DATA');
            }
            amount(row.amount_cents);
            patientIds.add(row.patient_id);
            if (typeof row.created_by === 'string') actorIds.add(row.created_by);
            if (typeof row.paid_by === 'string') actorIds.add(row.paid_by);
        }

        const [patientsResult, profilesResult] = await Promise.all([
            patientIds.size
                ? db.from('leads').select('id,contact_name,company').eq('organization_id', organizationId).in('id', [...patientIds])
                : Promise.resolve({ data: [], error: null }),
            actorIds.size
                ? db.from('profiles').select('id,full_name').eq('organization_id', organizationId).in('id', [...actorIds])
                : Promise.resolve({ data: [], error: null }),
        ]);
        if (patientsResult.error || !Array.isArray(patientsResult.data)
            || profilesResult.error || !Array.isArray(profilesResult.data)) {
            throw new Error('PIX_RECONCILIATION_UNAVAILABLE');
        }
        const patientNames = new Map<string, string>();
        for (const row of patientsResult.data as { id: unknown; contact_name: unknown; company: unknown }[]) {
            if (typeof row.id !== 'string' || !UUID.test(row.id)) throw new Error('PIX_RECONCILIATION_INVALID_DATA');
            const name = typeof row.contact_name === 'string' ? row.contact_name.trim() : '';
            const company = typeof row.company === 'string' ? row.company.trim() : '';
            patientNames.set(row.id, name || company || 'Paciente não identificado');
        }
        const profileNames = new Map<string, string>();
        for (const row of profilesResult.data as { id: unknown; full_name: unknown }[]) {
            if (typeof row.id !== 'string' || !UUID.test(row.id)) throw new Error('PIX_RECONCILIATION_INVALID_DATA');
            profileNames.set(row.id, typeof row.full_name === 'string' && row.full_name.trim() ? row.full_name.trim() : 'Usuário não identificado');
        }

        const allRows = rawRows.map((row): PixReconciliationRow => {
            const patientId = row.patient_id as string;
            const createdBy = row.created_by as string | null;
            const paidBy = row.paid_by as string | null;
            return {
                id: row.id as string,
                patientId,
                patientName: patientNames.get(patientId) ?? 'Paciente não identificado',
                amountCents: amount(row.amount_cents),
                dueOn: row.due_on as string,
                txid: row.pix_txid as string,
                status: row.status as PixReconciliationRow['status'],
                createdVia: row.created_via as 'manual' | 'automatic' | 'bank',
                createdAt: row.created_at as string,
                createdBy: row.created_via === 'automatic' ? 'Rotina automática'
                    : createdBy ? profileNames.get(createdBy) ?? 'Usuário não identificado' : 'Usuário não identificado',
                confirmedAt: row.paid_at as string | null,
                confirmedBy: paidBy ? profileNames.get(paidBy) ?? 'Usuário não identificado' : null,
                appointmentCount: (row.appointment_ids as string[]).length,
            };
        });
        const summary = allRows.reduce<PixReconciliationSummary>((value, row) => {
            // A replaced charge would count the same consultations twice.
            if (row.status === 'replaced') return value;
            value.count += 1;
            value.amountCents += row.amountCents;
            if (!Number.isSafeInteger(value.amountCents)) throw new Error('PIX_RECONCILIATION_INVALID_DATA');
            if (row.status === 'open') {
                value.openCount += 1;
                value.openAmountCents += row.amountCents;
                if (!Number.isSafeInteger(value.openAmountCents)) throw new Error('PIX_RECONCILIATION_INVALID_DATA');
            } else {
                value.confirmedCount += 1;
                value.confirmedAmountCents += row.amountCents;
                if (!Number.isSafeInteger(value.confirmedAmountCents)) throw new Error('PIX_RECONCILIATION_INVALID_DATA');
            }
            return value;
        }, { count: 0, amountCents: 0, openCount: 0, openAmountCents: 0, confirmedCount: 0, confirmedAmountCents: 0 });

        return {
            filters, timeZone, preparedAt: new Date(now).toISOString(),
            rows: filters.status === 'all' ? allRows : allRows.filter((row) => row.status === filters.status),
            summary,
        };
    }
}

function csvCell(value: string): string {
    const safe = /^[\u0000-\u0020]*[=+\-@]/.test(value) ? `'${value}` : value;
    return `"${safe.replaceAll('"', '""')}"`;
}

function brl(valueInCents: number): string {
    return (valueInCents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** Semicolon-delimited for Brazilian spreadsheet defaults; no Pix payload is exported. */
export function pixReconciliationCsv(report: PixReconciliationReport): string {
    const header = ['Paciente', 'Vencimento', 'Valor (R$)', 'TxID Pix', 'Consultas incluídas', 'Criada em (ISO)',
        'Situação no CRM', 'Conferida no CRM em (ISO)', 'Conferida por', 'Origem', 'Criada por'];
    const lines = [header.map(csvCell).join(';')];
    for (const row of report.rows) {
        lines.push([
            row.patientName, row.dueOn, brl(row.amountCents), row.txid, String(row.appointmentCount), row.createdAt,
            row.status === 'paid' ? 'Confirmada pela equipe no CRM' : row.status === 'replaced' ? 'Substituída' : 'Aguardando conferência no banco',
            row.confirmedAt ?? '', row.confirmedBy ?? '', row.createdVia === 'automatic' ? 'Automática' : row.createdVia === 'bank' ? 'Pix bancário' : 'Manual', row.createdBy,
        ].map(csvCell).join(';'));
    }
    return `\uFEFF${lines.join('\r\n')}\r\n`;
}
