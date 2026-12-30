import { formatTaxId, isValidCpf } from '@/lib/cpf';
import { csvCell } from '@/services/PaymentLedgerService';

export type DmedTotal = { patientId: string; receivedCents: number; refundedCents: number };
export type DmedPatient = {
    patientId: string; name: string; cpf: string;
    /** Only when the financial guardian is enabled. */
    guardian: { name: string; relationship: string | null; cpf: string } | null;
};
export type DmedRow = {
    patientId: string; payerName: string; payerCpf: string; beneficiaryName: string; beneficiaryCpf: string;
    receivedCents: number; refundedCents: number; netCents: number; issues: string[];
};
export type DmedReport = {
    year: number; rows: DmedRow[];
    /** Paid by a company: the DMED carries only what individuals paid. */
    companyRows: DmedRow[];
    receivedCents: number; refundedCents: number; netCents: number; pendingCount: number;
};

const issuesOf = (payerName: string, payerCpf: string, patient: DmedPatient, payerIsPatient: boolean): string[] => [
    ...(payerName ? [] : ['Pagador sem nome']),
    ...(!payerCpf ? ['Pagador sem CPF'] : isValidCpf(payerCpf) ? [] : ['CPF do pagador inválido']),
    ...(payerIsPatient ? [] : !patient.cpf ? ['Paciente sem CPF'] : isValidCpf(patient.cpf) ? [] : ['CPF do paciente inválido']),
];

/**
 * One line per patient, under who is billed today: the financial guardian when enabled, otherwise the patient.
 * The DMED (IN RFB 2.074/2022) takes CPF and name of payer and beneficiary and the year's amounts from individuals.
 */
export function buildDmed(year: number, totals: DmedTotal[], patients: DmedPatient[]): DmedReport {
    const byId = new Map(patients.map((patient) => [patient.patientId, patient]));
    const rows: DmedRow[] = [];
    const companyRows: DmedRow[] = [];
    for (const total of totals) {
        const patient = byId.get(total.patientId) ?? { patientId: total.patientId, name: '', cpf: '', guardian: null };
        const { guardian } = patient;
        const company = guardian?.relationship === 'company';
        const payerName = (guardian ? guardian.name : patient.name).trim();
        const payerCpf = (guardian ? guardian.cpf : patient.cpf).trim();
        const row: DmedRow = {
            patientId: patient.patientId, payerName, payerCpf: formatTaxId(payerCpf),
            beneficiaryName: patient.name.trim() || 'Paciente não identificado', beneficiaryCpf: formatTaxId(patient.cpf),
            receivedCents: total.receivedCents, refundedCents: total.refundedCents,
            netCents: total.receivedCents - total.refundedCents,
            issues: company ? [] : issuesOf(payerName, payerCpf, patient, !guardian),
        };
        (company ? companyRows : rows).push(row);
    }
    const order = (a: DmedRow, b: DmedRow) => a.payerName.localeCompare(b.payerName, 'pt-BR') || a.beneficiaryName.localeCompare(b.beneficiaryName, 'pt-BR');
    rows.sort(order);
    companyRows.sort(order);
    const sum = (pick: (row: DmedRow) => number) => rows.reduce((total, row) => total + pick(row), 0);
    return {
        year, rows, companyRows,
        receivedCents: sum((row) => row.receivedCents), refundedCents: sum((row) => row.refundedCents),
        netCents: sum((row) => row.netCents), pendingCount: rows.filter((row) => row.issues.length > 0).length,
    };
}

const brl = (cents: number) => (cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Semicolon-delimited with BOM for Brazilian spreadsheets. It supports the declaration; it is not the DMED file. */
export function dmedCsv(report: DmedReport): string {
    const header = ['Ano', 'Entra na DMED', 'Pagador', 'CPF do pagador', 'Paciente', 'CPF do paciente', 'Recebido (R$)', 'Devolvido (R$)', 'Líquido (R$)', 'Pendências'];
    const line = (row: DmedRow, included: boolean) => [
        csvCell(String(report.year)), csvCell(included ? 'Sim' : 'Não: pago por empresa'), csvCell(row.payerName), csvCell(row.payerCpf),
        csvCell(row.beneficiaryName), csvCell(row.beneficiaryCpf),
        // Generated here, never typed: a negative net must stay a number.
        `"${brl(row.receivedCents)}"`, `"${brl(row.refundedCents)}"`, `"${brl(row.netCents)}"`,
        csvCell(row.issues.join('; ')),
    ].join(';');
    const lines = [header.map(csvCell).join(';'), ...report.rows.map((row) => line(row, true)), ...report.companyRows.map((row) => line(row, false))];
    return `\uFEFF${lines.join('\r\n')}\r\n`;
}
