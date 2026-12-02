import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { resolveLeadFunnel } from '../src/config/lead-funnel';
import {
    JOURNEY_STALLED_DAYS, exitStages, formatAppointmentShort, formatDaysAgo, journeyCardState, journeyPhaseGroups,
    lastStageMoves, matchesJourneyQuickFilter, nextAppointments, stagePhase,
} from '../src/config/journey-board';
import { latestHandoffNote, type InboxMessage } from '../src/config/service-inbox';

const clinic = resolveLeadFunnel({ preset: 'psychology_clinic' });
const generic = resolveLeadFunnel(null);
const day = 86_400_000;
const now = Date.parse('2026-12-01T15:00:00Z');

describe('journey board phases', () => {
    it('groups the clinic stages in Chegada, Cuidado and Depois and keeps exits apart', () => {
        const groups = journeyPhaseGroups(clinic);
        expect(groups.map((group) => group.label)).toEqual(['Chegada', 'Cuidado', 'Depois']);
        expect(groups[0].stages.map((stage) => stage.label)).toEqual(['Novo contato', 'Em atendimento', 'Triagem']);
        expect(groups[1].stages.map((stage) => stage.label)).toEqual(['Avaliação agendada', 'Em acompanhamento']);
        expect(groups[2].stages.map((stage) => stage.label)).toEqual(['Encerrado / alta', 'Reativação autorizada']);
        expect(exitStages(clinic).map((stage) => stage.label)).toEqual(['Não agendou']);
        expect(groups.flatMap((group) => group.stages).some((stage) => stage.kind === 'lost')).toBe(false);
    });

    it('derives a phase from the kind when a funnel defines none', () => {
        expect(generic.stages.map((stage) => stagePhase(stage))).toEqual(['arrival', 'arrival', 'arrival', 'care', null]);
    });

    it('keeps renamed labels, since phases follow the stored key', () => {
        const renamed = resolveLeadFunnel({ preset: 'psychology_clinic', labels: { Triagem: 'Acolhimento' } });
        expect(journeyPhaseGroups(renamed)[0].stages.map((stage) => stage.label)).toContain('Acolhimento');
    });
});

describe('journey card state', () => {
    const lead = { id: 'a', status: 'Triagem', created_at: new Date(now - 10 * day).toISOString(), owner_id: 'me' };

    it('counts days from the latest stage change and flags people standing still', () => {
        const lastMoves = lastStageMoves([
            { lead_id: 'a', created_at: new Date(now - 6 * day).toISOString() },
            { lead_id: 'a', created_at: new Date(now - (JOURNEY_STALLED_DAYS + 1) * day).toISOString() },
            { lead_id: 'a', created_at: 'invalid' },
        ]);
        const state = journeyCardState(clinic, lead, { lastMoves, appointments: {}, now });
        expect(state.days).toBe(JOURNEY_STALLED_DAYS + 1);
        expect(state.stalled).toBe(true);
        expect(state.nextStep).toBe('Agendar avaliação');
        expect(matchesJourneyQuickFilter('stalled', lead, state, 'me')).toBe(true);
        expect(matchesJourneyQuickFilter('mine', lead, state, 'other')).toBe(false);
        expect(matchesJourneyQuickFilter('mine', lead, state, null)).toBe(false);
    });

    it('an appointment ahead replaces the warning; past and cancelled ones are ignored', () => {
        const appointments = nextAppointments([
            { leadId: 'a', status: 'confirmed', start: new Date(now - day).toISOString(), serviceName: 'Avaliação', professionalName: 'X', contactConfirmed: false },
            { leadId: 'a', status: 'cancelled', start: new Date(now + day).toISOString(), serviceName: 'Avaliação', professionalName: 'Y', contactConfirmed: false },
            { leadId: 'a', status: 'confirmed', start: new Date(now + 3 * day).toISOString(), serviceName: 'Avaliação', professionalName: 'Z', contactConfirmed: true },
            { leadId: 'a', status: 'confirmed', start: new Date(now + 2 * day).toISOString(), serviceName: 'Avaliação', professionalName: 'W', contactConfirmed: false },
            { leadId: null, status: 'confirmed', start: new Date(now + day).toISOString(), serviceName: 'Avaliação', professionalName: 'V', contactConfirmed: false },
        ], now);
        expect(appointments.a.professionalName).toBe('W');
        const state = journeyCardState(clinic, lead, { lastMoves: {}, appointments, now });
        expect(state.stalled).toBe(false);
        expect(state.appointment?.professionalName).toBe('W');
    });

    it('never flags people in care or after it', () => {
        const state = journeyCardState(clinic, { ...lead, status: 'Convertido' }, { lastMoves: {}, appointments: {}, now });
        expect(state.stalled).toBe(false);
    });

    it('writes short times in the organization time zone', () => {
        const tz = 'America/Sao_Paulo';
        expect(formatAppointmentShort('2026-12-01T19:30:00Z', tz, now)).toBe('Hoje 16:30');
        expect(formatAppointmentShort('2026-12-02T12:00:00Z', tz, now)).toBe('Amanhã 09:00');
        expect(formatAppointmentShort('2026-12-04T22:00:00Z', tz, now)).toMatch(/^sex\.? 04\/12 19:00$/);
        expect(formatDaysAgo(0)).toBe('hoje');
        expect(formatDaysAgo(1)).toBe('há 1 dia');
        expect(formatDaysAgo(4)).toBe('há 4 dias');
    });
});

describe('conversation hand-over note', () => {
    const message = (senderType: InboxMessage['senderType'], content: string): InboxMessage => ({ id: content, senderType, senderName: null, content, createdAt: '2026-12-01T14:05:00Z' });
    it('shows the assistant latest reason for passing the conversation', () => {
        expect(latestHandoffNote([
            message('system', 'O assistente passou a conversa para a equipe.'),
            message('contact', 'oi'),
            message('system', 'O assistente não conseguiu responder (sem horário) e passou a conversa para a equipe.'),
        ])).toMatch(/^O assistente não conseguiu responder \(sem horário\)/);
        expect(latestHandoffNote([message('contact', 'passou para a equipe')])).toBeNull();
        expect(latestHandoffNote(undefined)).toBeNull();
    });
});

describe('care screens wiring', () => {
    const page = readFileSync('src/app/(dashboard)/leads/page.tsx', 'utf8');
    const client = readFileSync('src/app/(dashboard)/leads/client-page.tsx', 'utf8');
    const inbox = readFileSync('src/components/inbox/ServiceInbox.tsx', 'utf8');
    const actions = readFileSync('src/app/(dashboard)/atendimento/actions.ts', 'utf8');
    const leadActions = readFileSync('src/app/(dashboard)/leads/actions.ts', 'utf8');

    it('shows the journey board only in the care layout and keeps the commercial screen otherwise', () => {
        expect(page).toContain("shell.workspace.layout === 'care' ? await getJourneyBoardContext()");
        expect(client).toContain('<JourneyBoard');
        expect(client).toContain('<LeadKanban');
        expect(client).toContain('<StatsGrid');
    });

    it('loads the board context and the side panel inside the caller organization', () => {
        expect(leadActions).toMatch(/getJourneyBoardContext[\s\S]*?requireSessionContext\(\)/);
        expect(actions).toMatch(/getInboxLeadProfile[\s\S]*?requirePermission\('leads:edit'\)[\s\S]*?isId\(leadId\)/);
    });

    it('puts the person card beside the conversation; boxes in a side column on wide screens, above the list otherwise', () => {
        expect(inbox).toContain('<ContactPanel');
        expect(inbox).toContain('aria-label="Caixas de conversa"');
        expect(inbox).toContain('xl:grid-cols-[var(--ds-inbox-filters-width)_var(--ds-inbox-list-width)_minmax(0,1fr)]');
        expect(inbox).toContain('xl:hidden');
    });
});
