/**
 * The patient statement as text for WhatsApp. It carries dates and values only: no service or
 * professional name leaves in a message.
 */
import { WHATSAPP_LIMITS, firstNameOf } from '@/config/whatsapp';
import type { PatientBalance } from './receivables';

/** More consultations than this are summed, not listed. */
const LISTED = 30;

const brl = (cents: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(cents / 100);
export const calendarDate = (day: string) => `${day.slice(8, 10)}/${day.slice(5, 7)}/${day.slice(0, 4)}`;
const dueText = (dueOn: string, today: string) => `${dueOn < today ? 'venceu' : 'vence'} em ${calendarDate(dueOn)}`;
const OUTCOMES: Record<string, string> = { Cancelamento: 'cancelamento', Remarcação: 'remarcação', 'Falta sem aviso': 'falta' };

export function statementText(input: { balance: PatientBalance; today: string; timeZone: string },
    contact: { name: string; patientName: string; forGuardian: boolean }): string {
    const { balance, today, timeZone } = input;
    const sessionDate = new Intl.DateTimeFormat('pt-BR', { timeZone, day: '2-digit', month: '2-digit', year: 'numeric' });
    const patient = contact.forGuardian ? firstNameOf(contact.patientName) : '';
    const listed = balance.sessions.slice(-LISTED);
    const hidden = balance.sessions.length - listed.length;
    const lines = listed.map((session) => {
        const outcome = OUTCOMES[session.outcome];
        return `• ${sessionDate.format(new Date(session.startsAt))}${outcome ? ` (${outcome})` : ''}: ${brl(session.amountCents)}, ${dueText(session.dueOn, today)}`;
    });
    if (hidden) lines.unshift(`• ${hidden} consulta(s) anteriores, incluídas no total`);
    const head = [
        `Olá, ${firstNameOf(contact.name) || 'tudo bem'}!`,
        `Extrato das consultas em aberto${patient ? ` de ${patient}` : ''} em ${calendarDate(today)}:`,
        lines.join('\n'),
        [balance.abatedCents ? `Já pago ou abatido: ${brl(balance.abatedCents)}` : null, `Total em aberto: ${brl(balance.totalCents)}`].filter(Boolean).join('\n'),
    ];
    const tail = 'Se você já pagou, envie o comprovante nesta conversa. A baixa aparece depois da conferência no extrato bancário.';
    // Each code goes whole or not at all.
    for (const charge of balance.charges) {
        if (!charge.payload) continue;
        const block = `Pix copia e cola (${brl(charge.balanceCents)}, ${dueText(charge.dueOn, today)}):\n${charge.payload}`;
        if ([...head, block, tail].join('\n\n').length <= WHATSAPP_LIMITS.text) head.push(block);
    }
    return [...head, tail].join('\n\n');
}
