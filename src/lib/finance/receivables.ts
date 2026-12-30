/**
 * What a patient owes, read from the same data as Cobranças: open Pix charges plus the consultations
 * that are not in any of them. Pure rules for the delinquency panel and the patient statement.
 */
import type { MonthlyBillingPreviewPatient } from '@/services/MonthlyBillingPreviewService';
import { daysBetween } from './reminders';

export type OpenSession = {
    appointmentId: string; startsAt: string; serviceName: string; professionalName: string;
    amountCents: number; dueOn: string; chargeId: string | null; outcome: string;
};
export type OpenPix = {
    id: string; dueOn: string; balanceCents: number; paidCents: number; creditCents: number;
    /** Copy-and-paste code; null when part was already paid, because the code is for the full value. */
    payload: string | null; qrCodeDataUrl: string | null; sent: boolean;
};
export type PatientBalance = {
    sessions: OpenSession[];
    charges: OpenPix[];
    /** Already paid in part or covered by credit, inside the open charges. */
    abatedCents: number;
    totalCents: number;
    unpricedSessions: number;
};

const SENT = ['sent_automatic', 'sent_manual'];

/** Open balance of one patient. `partials` holds what was already received per open charge. */
export function patientBalance(patient: MonthlyBillingPreviewPatient, partials: ReadonlyMap<string, number>): PatientBalance {
    const sessions: OpenSession[] = [];
    const charges: OpenPix[] = [];
    let abatedCents = 0;
    for (const charge of patient.charges) {
        const paidCents = partials.get(charge.id) ?? 0;
        const creditCents = charge.reservedCreditCents ?? 0;
        abatedCents += paidCents + creditCents;
        charges.push({
            id: charge.id, dueOn: charge.dueOn, balanceCents: Math.max(0, charge.amountCents - paidCents), paidCents, creditCents,
            payload: paidCents ? null : charge.payload, qrCodeDataUrl: paidCents ? null : charge.qrCodeDataUrl,
            sent: SENT.includes(charge.whatsappNotificationStatus),
        });
        for (const item of charge.items) {
            sessions.push({
                appointmentId: item.appointmentId, startsAt: item.startsAt, serviceName: item.serviceName, professionalName: item.professionalName,
                amountCents: item.amountCents, dueOn: charge.dueOn, chargeId: charge.id, outcome: item.outcome ?? '',
            });
        }
    }
    const inCharge = new Set(sessions.map((session) => session.appointmentId));
    let unpricedSessions = 0;
    let looseCents = 0;
    for (const item of patient.items) {
        // An unmarked past consultation is not owed yet.
        if (!item.selectable || item.openChargeId || inCharge.has(item.appointmentId)) continue;
        if (item.amountCents === null) { unpricedSessions++; continue; }
        looseCents += item.amountCents;
        sessions.push({
            appointmentId: item.appointmentId, startsAt: item.startsAt, serviceName: item.serviceName, professionalName: item.professionalName,
            amountCents: item.amountCents, dueOn: item.dueOn, chargeId: null, outcome: item.outcome ?? '',
        });
    }
    sessions.sort((a, b) => a.startsAt.localeCompare(b.startsAt));
    charges.sort((a, b) => a.dueOn.localeCompare(b.dueOn));
    return { sessions, charges, abatedCents, totalCents: looseCents + charges.reduce((sum, charge) => sum + charge.balanceCents, 0), unpricedSessions };
}

export const AGE_BUCKETS = ['1-30', '31-60', '61-90', '90+'] as const;
export type AgeBucket = typeof AGE_BUCKETS[number];
export const AGE_BUCKET_LABELS: Record<AgeBucket, string> = { '1-30': '1 a 30 dias', '31-60': '31 a 60 dias', '61-90': '61 a 90 dias', '90+': 'Mais de 90 dias' };
export const ageBucket = (days: number): AgeBucket => days <= 30 ? '1-30' : days <= 60 ? '31-60' : days <= 90 ? '61-90' : '90+';

export type Overdue = {
    overdueCents: number;
    oldestDueOn: string;
    daysLate: number;
    /** Overdue Pix charges, and how many of them were never sent to the patient. */
    pixCount: number;
    unsentPixCount: number;
    /** Overdue consultations that no Pix covers. */
    looseSessions: number;
    oldestSessionAt: string | null;
};

/** The part of a balance already past due, or null. Due today is not late. */
export function overdueOf(balance: PatientBalance, today: string): Overdue | null {
    const pix = balance.charges.filter((charge) => charge.dueOn < today && charge.balanceCents > 0);
    const loose = balance.sessions.filter((session) => !session.chargeId && session.dueOn < today);
    const overdueCents = pix.reduce((sum, charge) => sum + charge.balanceCents, 0) + loose.reduce((sum, session) => sum + session.amountCents, 0);
    if (!overdueCents) return null;
    const oldestDueOn = [...pix.map((charge) => charge.dueOn), ...loose.map((session) => session.dueOn)].sort()[0];
    const chargeIds = new Set(pix.map((charge) => charge.id));
    const late = balance.sessions.filter((session) => (session.chargeId ? chargeIds.has(session.chargeId) : session.dueOn < today));
    return {
        overdueCents, oldestDueOn, daysLate: daysBetween(oldestDueOn, today), pixCount: pix.length,
        unsentPixCount: pix.filter((charge) => !charge.sent).length, looseSessions: loose.length, oldestSessionAt: late[0]?.startsAt ?? null,
    };
}

export type DelinquencyFilter = { bucket: AgeBucket | null; plan: string | null; search: string };

/** Filter values from the address bar; anything unknown means no filter. */
export function delinquencyFilter(input: { faixa?: unknown; plano?: unknown; busca?: unknown }): DelinquencyFilter {
    const one = (value: unknown) => typeof value === 'string' ? value.trim().slice(0, 80) : '';
    const bucket = one(input.faixa);
    return { bucket: (AGE_BUCKETS as readonly string[]).includes(bucket) ? bucket as AgeBucket : null, plan: one(input.plano) || null, search: one(input.busca) };
}

const plain = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export function filterDelinquency<T extends { daysLate: number; planName: string | null; patientName: string; guardianName: string | null }>(
    rows: readonly T[], filter: DelinquencyFilter): T[] {
    const search = plain(filter.search);
    return rows.filter((row) => (!filter.bucket || ageBucket(row.daysLate) === filter.bucket)
        && (!filter.plan || row.planName === filter.plan)
        && (!search || plain(`${row.patientName} ${row.guardianName ?? ''}`).includes(search)));
}
