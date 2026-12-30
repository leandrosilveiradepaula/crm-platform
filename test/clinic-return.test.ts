import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { firstFitPerEntry, waitlistFits, waitlistForTime, cleanWaitlistPreference, type WaitlistEntry } from '../src/config/waitlist';
import { buildLeadTimeline, type LeadTimelineAppointment } from '../src/config/lead-timeline';
import { returningLeads } from '../src/config/today';
import { resolveLeadFunnel, sanitizeLeadFunnelSettings } from '../src/config/lead-funnel';

const read = (file: string) => readFileSync(file, 'utf8');

const settings = {
    services: [{ id: 'aval', name: 'Avaliação', durationMinutes: 50 }, { id: 'casal', name: 'Terapia de casal', durationMinutes: 80 }],
    professionals: [{ id: 'ana', name: 'Dra. Ana', serviceIds: ['aval', 'casal'] }, { id: 'bia', name: 'Dra. Bia', serviceIds: ['aval'] }],
};
const entry = (id: string, createdAt: string, extra: Partial<WaitlistEntry> = {}): WaitlistEntry => ({
    id, leadId: `lead-${id}`, leadName: `Pessoa ${id}`, serviceId: null, serviceName: null, professionalId: null, professionalName: null,
    preference: null, weekdays: [], periods: [], notifyConsent: true, createdAt, ...extra,
});

describe('Waiting list', () => {
    it('fits by professional, service offered and length of the time', () => {
        const hour = { professionalId: 'bia', start: '2026-12-10T13:00:00Z', end: '2026-12-10T14:00:00Z' };
        expect(waitlistFits({ serviceId: null, professionalId: null }, hour, settings)).toBe(true);
        expect(waitlistFits({ serviceId: null, professionalId: 'ana' }, hour, settings)).toBe(false);
        expect(waitlistFits({ serviceId: 'aval', professionalId: null }, hour, settings)).toBe(true);
        // Dra. Bia does not do couples therapy, and 60 minutes are too short for it.
        expect(waitlistFits({ serviceId: 'casal', professionalId: null }, hour, settings)).toBe(false);
        expect(waitlistFits({ serviceId: 'casal', professionalId: null }, { ...hour, professionalId: 'ana' }, settings)).toBe(false);
        expect(waitlistFits({ serviceId: 'casal', professionalId: null }, { ...hour, professionalId: 'ana', end: '2026-12-10T14:30:00Z' }, settings)).toBe(true);
    });

    it('lists who fits first come first served and finds the first window per person', () => {
        const entries = [entry('b', '2026-12-02T10:00:00Z', { serviceId: 'aval' }), entry('a', '2026-12-01T10:00:00Z'), entry('c', '2026-12-01T09:00:00Z', { professionalId: 'ana' })];
        const time = { professionalId: 'bia', start: '2026-12-10T13:00:00Z', end: '2026-12-10T14:00:00Z' };
        expect(waitlistForTime(entries, time, settings).map((item) => item.id)).toEqual(['a', 'b']);
        const windows = [
            { professionalId: 'ana', professionalName: 'Dra. Ana', start: '2026-12-01T08:00:00Z', end: '2026-12-01T09:00:00Z' },
            { professionalId: 'bia', professionalName: 'Dra. Bia', start: '2026-12-04T13:00:00Z', end: '2026-12-04T14:00:00Z' },
            { professionalId: 'ana', professionalName: 'Dra. Ana', start: '2026-12-05T13:00:00Z', end: '2026-12-05T14:00:00Z' },
        ];
        const fits = firstFitPerEntry(entries, windows, settings, Date.parse('2026-12-02T12:00:00Z'));
        expect(fits.get('a')?.start).toBe('2026-12-04T13:00:00Z');
        expect(fits.get('c')?.start).toBe('2026-12-05T13:00:00Z');
        expect(cleanWaitlistPreference('  só   manhãs ')).toBe('só manhãs');
        expect(cleanWaitlistPreference(42)).toBeNull();
    });

    it('is a server-only table, one open entry per person, cleared when the person books or is erased', () => {
        const migration = read('supabase/migrations/20261206000000_platform_waitlist.sql');
        expect(migration).toContain('ENABLE ROW LEVEL SECURITY');
        expect(migration).toContain('REVOKE ALL ON TABLE public.waitlist_entries FROM anon');
        expect(migration).toContain('REVOKE ALL ON TABLE public.waitlist_entries FROM authenticated');
        expect(migration).toContain("WHERE status = 'waiting'");
        expect(migration).toContain('REFERENCES public.leads(id) ON DELETE CASCADE');
        const service = read('src/services/WaitlistService.ts');
        const statements = service.match(/\.from\('waitlist_entries'\)/g)?.length ?? 0;
        expect(statements).toBe(5);
        expect(service.match(/organization_id(: organizationId|', organizationId)/g)?.length).toBeGreaterThanOrEqual(statements);
        expect(read('src/services/SchedulingService.ts')).toContain('WaitlistService.markBooked(organizationId, input.leadId)');
    });

    it('is offered when booking, when a time opens and on the Agenda', () => {
        const actions = read('src/app/(dashboard)/atendimento/scheduling-actions.ts');
        expect(actions).toContain('export async function joinWaitlist(');
        expect(actions).toContain('export async function leaveWaitlist(');
        expect(actions).toMatch(/cancelAppointment[\s\S]*?waitlistFits/);
        const agenda = read('src/app/(dashboard)/agenda/actions.ts');
        expect(agenda).toMatch(/removeWaitlistEntry[\s\S]*?requirePermission\('leads:edit'\)[\s\S]*?WaitlistService\.remove\(organizationId, entryId\)/);
        expect(read('src/components/agenda/AgendaView.tsx')).toContain('id="lista-de-espera"');
        const sheet = read('src/components/inbox/SchedulingSheet.tsx');
        expect(sheet).toContain('function WaitlistBlock');
        expect(sheet).toContain('/agenda#lista-de-espera');
    });
});

describe('Full history on the lead card', () => {
    const appointment = (id: string, extra: Partial<LeadTimelineAppointment> = {}): LeadTimelineAppointment => ({
        id, service_name: 'Avaliação', professional_name: 'Dra. Ana', starts_at: '2026-12-01T13:00:00Z', status: 'confirmed',
        booked_by_type: 'agent', created_at: '2026-11-20T10:00:00Z', cancelled_at: null, attendance: null, attendance_at: null, rescheduled_from: null, ...extra,
    });

    it('joins journey, agenda and conversation, newest first', () => {
        const entries = buildLeadTimeline({
            events: [{ id: 'e1', kind: 'stage', fromStatus: 'Novo', toStatus: 'Triagem', lostReason: null, ownerName: null, actorType: 'user', actorName: 'Rita', createdAt: '2026-11-19T10:00:00Z' }],
            appointments: [
                appointment('a1', { status: 'cancelled', cancelled_at: '2026-11-21T10:00:00Z' }),
                appointment('a2', { rescheduled_from: 'a1', created_at: '2026-11-21T10:00:00Z', booked_by_type: 'user', attendance: 'no_show', attendance_at: '2026-12-01T15:00:00Z' }),
                appointment('a3', { status: 'cancelled', created_at: '2026-11-22T10:00:00Z', cancelled_at: '2026-11-23T10:00:00Z' }),
            ],
            messages: [
                { id: 'm1', sender_type: 'contact', content: 'Oi,   queria marcar', created_at: '2026-11-18T10:00:00Z' },
                { id: 'm2', sender_type: 'system', content: 'interno', created_at: '2026-11-18T10:01:00Z' },
                { id: 'm3', sender_type: 'agent', content: '  ', created_at: '2026-11-18T10:02:00Z' },
            ],
            stageLabel: (status) => status || '',
            timeZone: 'America/Sao_Paulo',
        });
        expect(entries.map((item) => item.title)).toEqual([
            'Faltou', 'Agendamento cancelado', 'Agendado', 'Remarcado', 'Agendado', expect.any(String), 'Mensagem do contato',
        ]);
        expect(entries.find((item) => item.id === 'message-m1')?.detail).toBe('Oi, queria marcar');
        expect(entries.find((item) => item.id === 'booked-a1')?.actor).toBe('Assistente virtual');
        // The cancellation replaced by the reschedule is not told twice.
        expect(entries.some((item) => item.id === 'cancelled-a1')).toBe(false);
    });

    it('is loaded per organization and filtered in the drawer', () => {
        const actions = read('src/app/(dashboard)/leads/actions.ts');
        expect(actions).toMatch(/getLeadTimeline\(leadId: string\)[\s\S]*?requirePermission\('leads:edit'\)[\s\S]*?isId\(leadId\)/);
        const service = read('src/services/LeadService.ts');
        const messages = service.slice(service.indexOf('static async timelineMessages'), service.indexOf('static async getLeadProfile'));
        expect(messages.match(/\.eq\('organization_id', organizationId\)/g)?.length).toBeGreaterThanOrEqual(2);
        const drawer = read('src/components/leads/LeadDrawer.tsx');
        expect(drawer).toContain('getLeadTimeline(lead.id)');
        expect(drawer).toContain('role="radiogroup"');
    });

    it('keeps the top of the card to stage, main actions and a menu', () => {
        const drawer = read('src/components/leads/LeadDrawer.tsx');
        expect(drawer).toContain('aria-label="Mais ações do lead"');
    });
});

describe('Who can come back', () => {
    const funnel = resolveLeadFunnel({ preset: 'psychology_clinic' });
    const now = Date.parse('2026-12-02T12:00:00Z');
    const lead = (id: string, status: string, created: string) => ({ id, status, source: null, created_at: created, contact_name: `Pessoa ${id}`, company: null });

    it('lists discharges older than the setting and authorized reactivations, without upcoming appointments', () => {
        const leads = [
            lead('old', 'Encerrado', '2026-01-01T00:00:00Z'),
            lead('recent', 'Encerrado', '2026-01-01T00:00:00Z'),
            lead('auth', 'Reativação autorizada', '2026-11-30T00:00:00Z'),
            lead('booked', 'Encerrado', '2026-01-01T00:00:00Z'),
            lead('care', 'Convertido', '2026-01-01T00:00:00Z'),
        ];
        const events = [
            { lead_id: 'old', created_at: '2026-07-01T00:00:00Z' },
            { lead_id: 'recent', created_at: '2026-11-01T00:00:00Z' },
        ];
        const list = returningLeads(funnel, leads, events, now, 3, (id) => id === 'booked');
        expect(list.map((item) => [item.leadId, item.authorized])).toEqual([['auth', true], ['old', false]]);
        expect(list[1]).toMatchObject({ leadName: 'Pessoa old', stageLabel: 'Encerrado / alta', since: '2026-07-01T00:00:00.000Z' });
        expect(returningLeads(funnel, leads, events, now, null)).toEqual([]);
    });

    it('defaults to 3 months and can be turned off in Configurações, Funil', () => {
        expect(funnel.returnMonths).toBe(3);
        expect(resolveLeadFunnel({ preset: 'psychology_clinic', returnMonths: 6 }).returnMonths).toBe(6);
        expect(resolveLeadFunnel({ preset: 'psychology_clinic', returnMonths: 0 }).returnMonths).toBeNull();
        expect(sanitizeLeadFunnelSettings({ returnMonths: 5 }).returnMonths).toBeUndefined();
        expect(read('src/components/settings/LeadFunnelSettings.tsx')).toContain('Quem pode voltar');
    });

    it('shows on Hoje only for funnels with a discharge stage', () => {
        const actions = read('src/app/(dashboard)/hoje/actions.ts');
        expect(actions).toContain("stage.kind === 'closed'");
        expect(actions).toContain('returningLeads(funnel, journey.leads, journey.events, now, returnMonths');
        const view = read('src/components/today/TodayView.tsx');
        expect(view).toContain('Quem pode voltar');
        expect(view).toContain('Retomar contato');
        expect(resolveLeadFunnel({ preset: 'generic' }).stages.some((stage) => stage.kind === 'closed')).toBe(false);
    });
});
