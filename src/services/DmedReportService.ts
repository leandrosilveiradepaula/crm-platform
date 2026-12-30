import { buildDmed, type DmedPatient, type DmedReport, type DmedTotal } from '@/lib/finance/dmed';
import { createAdminClient } from '@/lib/supabase/admin';

const chunks = <T,>(items: T[], size = 150): T[][] => Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, (index + 1) * size));

/** The year asked for, or the one being declared: until March, last year's. */
export function dmedYear(value: unknown, today: Date = new Date()): number {
    const year = typeof value === 'string' && /^20\d{2}$/.test(value) ? Number(value) : null;
    if (year) return year;
    return today.getUTCMonth() < 3 ? today.getUTCFullYear() - 1 : today.getUTCFullYear();
}

/** Server-only, tenant-scoped. It carries CPFs: the caller must enforce billing:confirm. */
export class DmedReportService {
    static async report(organizationId: string, year: number): Promise<DmedReport> {
        const db = createAdminClient();
        const { data, error } = await db.rpc('finance_dmed_totals', { p_org: organizationId, p_year: year });
        if (error || !Array.isArray(data)) throw new Error('DMED_UNAVAILABLE');
        const totals = (data as Array<Record<string, unknown>>).map((row): DmedTotal => ({
            patientId: String(row.patientId), receivedCents: Number(row.receivedCents), refundedCents: Number(row.refundedCents),
        }));
        const patients = new Map<string, DmedPatient>();
        for (const part of chunks(totals.map((row) => row.patientId))) {
            const [leads, guardians] = await Promise.all([
                db.from('leads').select('id,contact_name,company,cnpj').eq('organization_id', organizationId).in('id', part),
                db.from('patient_financial_guardians').select('lead_id,enabled,name,relationship,cpf').eq('organization_id', organizationId).in('lead_id', part),
            ]);
            if (leads.error || guardians.error) throw new Error('DMED_UNAVAILABLE');
            for (const lead of (leads.data ?? []) as Array<{ id: string; contact_name: string | null; company: string | null; cnpj: string | null }>) {
                patients.set(lead.id, { patientId: lead.id, name: lead.contact_name?.trim() || lead.company?.trim() || '', cpf: lead.cnpj ?? '', guardian: null });
            }
            for (const row of (guardians.data ?? []) as Array<{ lead_id: string; enabled: boolean; name: string | null; relationship: string | null; cpf: string | null }>) {
                const patient = patients.get(row.lead_id);
                if (patient && row.enabled) patient.guardian = { name: row.name ?? '', relationship: row.relationship, cpf: row.cpf ?? '' };
            }
        }
        return buildDmed(year, totals, [...patients.values()]);
    }
}
