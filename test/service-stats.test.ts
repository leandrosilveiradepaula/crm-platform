import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { computeServiceStats, formatMinutes, serviceStatsCsv } from '../src/config/service-stats';
import { defaultServiceAgentSettings, serviceAgentReadiness } from '../src/config/service-agent';

const NOW = Date.parse('2026-12-02T18:00:00Z');
const ago = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString();

describe('service statistics', () => {
    const conversations = [
        // Assistant answered and closed it alone.
        { id: 'a', status: 'closed', handled_by: 'agent', assigned_to: null, queue: 'Recepção', channel: 'whatsapp', created_at: ago(300), closed_at: ago(200) },
        // Assistant handed over; the team answered 10 min later.
        { id: 'b', status: 'active', handled_by: 'human', assigned_to: 'm1', queue: 'Agendamentos', channel: 'whatsapp', created_at: ago(120), closed_at: null },
        // Waiting for the team since 30 min.
        { id: 'c', status: 'active', handled_by: 'human', assigned_to: null, queue: null, channel: 'whatsapp', created_at: ago(40), closed_at: null },
        // Older than the period and closed long ago: left out.
        { id: 'old', status: 'closed', handled_by: 'agent', assigned_to: null, queue: 'Recepção', channel: 'whatsapp', created_at: ago(60 * 24 * 40), closed_at: ago(60 * 24 * 39) },
    ];
    const messages = [
        { conversation_id: 'a', sender_type: 'contact', sender_id: null, created_at: ago(300) },
        { conversation_id: 'a', sender_type: 'agent', sender_id: null, created_at: ago(299) },
        { conversation_id: 'b', sender_type: 'contact', sender_id: null, created_at: ago(120) },
        { conversation_id: 'b', sender_type: 'agent', sender_id: null, created_at: ago(118) },
        { conversation_id: 'b', sender_type: 'system', sender_id: null, created_at: ago(117) },
        { conversation_id: 'b', sender_type: 'contact', sender_id: null, created_at: ago(100) },
        { conversation_id: 'b', sender_type: 'human', sender_id: 'm1', created_at: ago(90) },
        { conversation_id: 'c', sender_type: 'contact', sender_id: null, created_at: ago(40) },
        { conversation_id: 'c', sender_type: 'agent', sender_id: null, created_at: ago(39) },
        { conversation_id: 'c', sender_type: 'system', sender_id: null, created_at: ago(38) },
        { conversation_id: 'c', sender_type: 'contact', sender_id: null, created_at: ago(30) },
    ];
    const stats = computeServiceStats({
        period: '7', now: NOW, timeZone: 'America/Sao_Paulo', conversations, messages,
        appointments: [{ booked_by_type: 'agent', status: 'confirmed', attendance: null, created_at: ago(50) }, { booked_by_type: 'user', status: 'confirmed', attendance: null, created_at: ago(50) }],
        members: [{ id: 'm1', name: 'Camila' }],
    });

    it('counts volume, resolution and who is waiting', () => {
        expect(stats.received).toBe(3);
        expect(stats.closed).toBe(1);
        expect(stats.resolutionRate).toBe(33);
        expect(stats.open).toBe(2);
        expect(stats.waitingTeam).toBe(1);
    });

    it('measures response times and the assistant share', () => {
        expect(stats.medianFirstResponseMinutes).toBe(1);
        expect(stats.medianTeamResponseMinutes).toBe(10);
        expect(stats.assistant).toMatchObject({ conversations: 3, resolvedAlone: 1, handoffs: 2, booked: 1, share: 100 });
    });

    it('lists each member and the days of the period', () => {
        expect(stats.members).toEqual([{ id: 'm1', name: 'Camila', conversations: 1, replies: 1, closed: 0, medianResponseMinutes: 10 }]);
        expect(stats.days).toHaveLength(7);
        expect(stats.days.reduce((sum, day) => sum + day.received, 0)).toBe(3);
        expect(stats.queues[0]).toEqual({ name: 'Recepção', count: 1 });
    });

    it('exports a spreadsheet safe against formulas', () => {
        const csv = serviceStatsCsv({ ...stats, members: [{ id: 'x', name: '=HYPERLINK("x")', conversations: 1, replies: 1, closed: 0, medianResponseMinutes: null }] });
        expect(csv.startsWith('﻿Indicador;Valor')).toBe(true);
        expect(csv).toContain(`"'=HYPERLINK(""x"")"`);
        expect(formatMinutes(85)).toBe('1 h 25 min');
        expect(formatMinutes(null)).toBe('—');
    });

    it('reads the organization only, behind the session', () => {
        const service = readFileSync('src/services/ServiceStatsService.ts', 'utf8');
        expect(service.match(/\.eq\('organization_id', organizationId\)/g)?.length).toBeGreaterThanOrEqual(3);
        const actions = readFileSync('src/app/(dashboard)/atendimento/estatisticas/actions.ts', 'utf8');
        expect(actions).toContain('requireSessionContext');
    });
});

describe('agent readiness', () => {
    it('starts low and reaches 100% when everything is ready', () => {
        const empty = serviceAgentReadiness({ settings: defaultServiceAgentSettings(true), documents: [], llmReady: false, llmTested: false, channelConnected: false, agentCanBook: false });
        expect(empty.percent).toBeLessThan(50);
        const settings = {
            ...defaultServiceAgentSettings(true), greeting: 'Olá', privacyNotice: 'LGPD', about: 'Clínica',
            services: [{ name: 'Psicoterapia', details: 'Sessões de 50 minutos' }], units: [{ name: 'Centro', address: 'Rua A, 1', modality: 'in_person' as const, hours: '' }],
            faq: [1, 2, 3].map((n) => ({ question: `P${n}`, answer: `R${n}` })), handoffTopics: ['Reembolso'],
        };
        const full = serviceAgentReadiness({ settings, documents: [{ enabled: true }], llmReady: true, llmTested: true, channelConnected: true, agentCanBook: true });
        expect(full.percent).toBe(100);
        expect(full.items.every((item) => item.done)).toBe(true);
    });
});
