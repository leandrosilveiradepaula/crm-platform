import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolveLeadFunnel } from '../src/config/lead-funnel';
import type { AttendanceRow } from '../src/config/attendance-insights';
import {
    computeOwnerDashboard, dashboardFacts, insightsInput, isInstagramLead, originLabel, parseInsights,
    type DashboardEvent, type DashboardLead, type OwnerDashboardInput,
} from '../src/config/owner-dashboard';

const NOW = Date.parse('2026-12-08T15:00:00Z');
const DAY = 86_400_000;
const TZ = 'America/Sao_Paulo';
const ago = (days: number) => new Date(NOW - days * DAY).toISOString();
const funnel = resolveLeadFunnel({ preset: 'psychology_clinic' });

let seq = 0;
const lead = (status: string, createdDaysAgo: number, extra: Partial<DashboardLead> = {}): DashboardLead => ({
    id: `l${++seq}`, status, source: null, origin: null, utm_source: null, utm_medium: null, lost_reason: null, created_at: ago(createdDaysAgo), ...extra,
});
const move = (leadId: string, from: string | null, to: string, daysAgo: number): DashboardEvent => ({ lead_id: leadId, kind: 'stage', from_status: from, to_status: to, created_at: ago(daysAgo) });

function input(partial: Partial<OwnerDashboardInput>): OwnerDashboardInput {
    return { now: NOW, timeZone: TZ, funnel, leads: [], events: [], attendance: null, agenda: null, professionals: [], survey: null, ...partial };
}

describe('Painel da TV: journey numbers', () => {
    it('counts contacts, new patients, stopped patients and churn over 30 days', () => {
        const insta = lead('Novo', 5, { source: 'Instagram', utm_source: 'instagram', utm_medium: 'profile_to_whatsapp' });
        const scheduled = lead('Avaliação agendada', 10, { source: 'Indicação' });
        const started = lead('Convertido', 20, { utm_source: 'instagram', utm_medium: 'click_to_whatsapp' });
        const lost = lead('Perdido', 12, { source: 'Instagram', lost_reason: 'Solicitou valores' });
        const old = lead('Convertido', 300);
        const ended = lead('Encerrado', 200);
        const previous = lead('Novo', 45);
        const events = [
            move(scheduled.id, 'Novo', 'Triagem', 9), move(scheduled.id, 'Triagem', 'Avaliação agendada', 8),
            move(started.id, 'Avaliação agendada', 'Convertido', 6),
            move(lost.id, 'Em Contato', 'Perdido', 3),
            move(ended.id, 'Convertido', 'Encerrado', 4),
        ];
        const result = computeOwnerDashboard(input({ leads: [insta, scheduled, started, lost, old, ended, previous], events }));
        expect(result.kpis.newContacts).toEqual({ value: 4, previous: 1 });
        // started moved into care 6 days ago; "old" has no history and arrived long ago.
        expect(result.kpis.newPatients.value).toBe(1);
        expect(result.kpis.activePatients).toBe(2);
        expect(result.kpis.stopped.value).toBe(1);
        expect(result.kpis.churnRate).toBeCloseTo(33.3, 1);
        expect(result.kpis.conversionRate).toBe(25);
        // Each funnel line counts who got there or further.
        expect(result.funnel[0]).toEqual({ label: 'Contatos', count: 4 });
        expect(result.funnel.find((row) => row.label === 'Avaliação agendada')?.count).toBe(2);
        expect(result.funnel[result.funnel.length - 1]).toEqual({ label: 'Em acompanhamento', count: 1 });
        expect(result.funnel.map((row) => row.count)).toEqual([...result.funnel.map((row) => row.count)].sort((a, b) => b - a));
        // Instagram: three came, one became a patient, one is stalled at the first contact, one left asking prices.
        expect(result.instagram).toMatchObject({ total: 3, converted: 1, open: 1, stalled: 1 });
        expect(result.instagram?.lost).toEqual([{ label: 'Solicitou valores', count: 1 }]);
        expect(result.origins).toEqual([{ label: 'Anúncio Instagram', count: 1 }]);
    });

    it('takes people brought from another system without history as starting care when they arrived', () => {
        const imported = lead('Convertido', 40, { source: 'Kommo' });
        const result = computeOwnerDashboard(input({ leads: [imported] }));
        expect(result.kpis.newPatients).toEqual({ value: 0, previous: 1 });
        const month = result.months.find((item) => item.newPatients === 1);
        expect(month?.label).toBe('out');
        expect(result.months).toHaveLength(6);
        expect(result.months[5].label).toBe('dez');
        expect(result.origins).toEqual([{ label: 'Kommo', count: 1 }]);
    });

    it('recognizes Instagram and short origin labels', () => {
        expect(isInstagramLead(lead('Novo', 1, { source: 'instagram' }))).toBe(true);
        expect(isInstagramLead(lead('Novo', 1, { source: 'Google' }))).toBe(false);
        expect(originLabel(lead('Novo', 1, { utm_source: 'whatsapp' }))).toBe('WhatsApp direto');
        expect(originLabel(lead('Novo', 1, { source: 'indicação' }))).toBe('Indicação');
        expect(originLabel(lead('Novo', 1))).toBe('Sem origem');
    });

    it('shows nothing invented for an empty organization', () => {
        const result = computeOwnerDashboard(input({}));
        expect(result.kpis.conversionRate).toBeNull();
        expect(result.kpis.churnRate).toBeNull();
        expect(result.instagram).toBeNull();
        expect(result.attendance).toBeNull();
        expect(result.agenda).toBeNull();
        expect(result.facts).toEqual([]);
    });
});

describe('Painel da TV: agenda and attendance', () => {
    const hour = (daysAhead: number, h: number) => new Date(Date.parse('2026-12-08T00:00:00-03:00') + daysAhead * DAY + h * 3_600_000).toISOString();
    const professionals = [
        { id: 'p1', name: 'Profissional A', units: ['Centro'], slotMinutes: 50 },
        { id: 'p2', name: 'Profissional B', units: ['Sul'], slotMinutes: 50 },
    ];

    it('computes occupancy and free slots by unit and kind', () => {
        const result = computeOwnerDashboard(input({
            professionals,
            agenda: {
                appointments: [
                    { start: hour(1, 9), end: hour(1, 12), status: 'confirmed', professionalId: 'p1', professionalName: 'Profissional A' },
                    { start: hour(1, 14), end: hour(1, 15), status: 'cancelled', professionalId: 'p1', professionalName: 'Profissional A' },
                ],
                free: [
                    { professionalId: 'p1', professionalName: 'Profissional A', start: hour(1, 14), end: hour(1, 15), kind: 'single_date' },
                    { professionalId: 'p2', professionalName: 'Profissional B', start: hour(2, 8), end: hour(2, 12), kind: 'every_week' },
                ],
            },
        }));
        expect(result.agenda).toMatchObject({ occupancy: 37.5, freeSlots: 5, freeSingle: 1, freeWeekly: 4 });
        expect(result.agenda?.units).toEqual([
            { label: 'Centro', occupancy: 75, freeSlots: 1 },
            { label: 'Sul', occupancy: 0, freeSlots: 4 },
        ]);
        expect(result.kpis.occupancy).toBe(37.5);
        expect(result.facts.some((fact) => fact.includes('Sul'))).toBe(true);
        expect(result.professionals.map((row) => row.name)).toEqual(['Profissional A', 'Profissional B']);
    });

    it('counts cancellations, misses and patients to look after without names', () => {
        const patient = lead('Convertido', 200);
        const row = (daysAgo: number, extra: Partial<AttendanceRow> = {}): AttendanceRow => ({
            id: `a${++seq}`, lead_id: patient.id, professional_id: 'p1', professional_name: 'Profissional A', starts_at: ago(daysAgo),
            status: 'confirmed', attendance: 'attended', cancel_reason: null, rescheduled_from: null, ...extra,
        });
        const rows = [row(25), row(18, { attendance: 'no_show' }), row(11, { status: 'cancelled', attendance: null, cancel_reason: 'Viagem' }), row(4, { attendance: 'no_show' })];
        const result = computeOwnerDashboard(input({ leads: [patient], attendance: rows, professionals }));
        expect(result.attendance).toMatchObject({ sessions: 4, cancelRate: 25, noShowRate: 50, risk: 0, gone: 1 });
        expect(result.attendance?.reasons).toEqual([{ label: 'Faltou', count: 2 }, { label: 'Viagem', count: 1 }]);
        expect(result.professionals[0]).toMatchObject({ name: 'Profissional A', held: 1, missRate: 75 });
        expect(JSON.stringify(result)).not.toContain(patient.id);
    });
});

describe('Painel da TV: insights', () => {
    it('sends the AI only numbers and keeps 2 to 5 short lines of its answer', () => {
        const dashboard = computeOwnerDashboard(input({ leads: [lead('Novo', 3, { source: 'Instagram' })] }));
        const text = insightsInput(dashboard);
        expect(text).toContain('Novos contatos: 1');
        expect(parseInsights('- Primeira frase com número 3.\n- Segunda frase com número 5.\n\n')).toEqual(['Primeira frase com número 3.', 'Segunda frase com número 5.']);
        expect(parseInsights('Só uma frase aqui.')).toBeNull();
        expect(parseInsights(Array.from({ length: 8 }, (_, index) => `${index + 1}. Frase número ${index + 1} do painel`).join('\n'))).toHaveLength(5);
        expect(dashboardFacts(dashboard)).toEqual(dashboard.facts);
    });

    it('is for administrators only and never shows patient names', () => {
        const actions = readFileSync('src/app/painel/actions.ts', 'utf8');
        expect(actions).toContain("requirePermission('settings:manage_organization')");
        const service = readFileSync('src/services/OwnerDashboardService.ts', 'utf8');
        expect(service).not.toMatch(/contact_name|namesOf/);
    });
});
