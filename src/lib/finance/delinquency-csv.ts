import { csvCell } from '@/services/PaymentLedgerService';
import type { DelinquencyRow } from '@/services/PatientReceivableService';
import { calendarDate } from './statement';

const brl = (cents: number) => (cents / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

/** Semicolon-delimited with BOM, like the other finance exports. */
export function delinquencyCsv(rows: readonly DelinquencyRow[]): string {
    const lines = [['Paciente', 'Responsável financeiro', 'Plano', 'Em atraso (R$)', 'Vencimento mais antigo', 'Dias de atraso', 'Pix vencidos', 'Consultas sem Pix', 'Comprovante aguardando extrato']
        .map(csvCell).join(';')];
    for (const row of rows) {
        lines.push([
            row.patientName, row.guardianName ?? '', row.planName ?? '', brl(row.overdueCents), calendarDate(row.oldestDueOn),
            String(row.daysLate), String(row.pixCount), String(row.looseSessions), row.proofReceived ? 'Sim' : 'Não',
        ].map(csvCell).join(';'));
    }
    return `\uFEFF${lines.join('\r\n')}\r\n`;
}
