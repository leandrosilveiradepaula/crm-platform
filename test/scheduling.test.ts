import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
    DEFAULT_SCHEDULING_SETTINGS, appointmentLine, availableSlots, bookingMessage, formatSlotHour, groupSlotsByDay, parseSlotRef,
    sanitizeSchedulingSettings, schedulingAgentNote, schedulingIssues, slotRef, slotsForAgent, zonedTimeToUtc,
} from '../src/config/scheduling';
import { whatsappAgentNote } from '../src/config/whatsapp';

const read = (file: string) => readFileSync(file, 'utf8');

const settings = sanitizeSchedulingSettings({
    provider: 'simulated',
    timeZone: 'America/Sao_Paulo',
    services: [{ id: 'aval', name: 'Avaliação inicial', durationMinutes: 50 }, { id: 'bad id!', name: 'x' }],
    professionals: [
        { id: 'ana', name: 'Ana Lima', serviceIds: ['aval', 'missing'] },
        { id: 'bruno', name: 'Bruno Reis', serviceIds: ['aval'] },
        { id: 'carla', name: 'Carla Dias', serviceIds: [] },
    ],
    hours: [[], [{ start: '09:00', end: '11:00' }], [], [], [], [], []],
    minNoticeHours: 2,
    horizonDays: 8,
    agentCanBook: true,
});

// Monday 1 Dec 2025, 06:00 in São Paulo (09:00 UTC).
const MONDAY_6AM = Date.UTC(2025, 11, 1, 9, 0);

describe('Scheduling settings', () => {
    it('keeps valid services and professionals and drops what does not fit', () => {
        expect(settings.services).toEqual([{ id: 'aval', name: 'Avaliação inicial', durationMinutes: 50, details: '',
            format: 'individual', capacity: null, staffPerSession: 1, price: null, pricePeriod: 'session', requiresServiceId: null, sessionHours: null, planPrices: [] }]);
        expect(settings.professionals.find((item) => item.id === 'ana')?.serviceIds).toEqual(['aval']);
        expect(settings.hours).toHaveLength(7);
        expect(sanitizeSchedulingSettings({ provider: 'external', timeZone: 'Mars/Base', minNoticeHours: -1, horizonDays: 999 }))
            .toMatchObject({ provider: 'none', timeZone: 'America/Sao_Paulo', minNoticeHours: 2, horizonDays: 14, agentCanBook: false });
    });

    it('drops overlapping or reversed intervals', () => {
        const value = sanitizeSchedulingSettings({ hours: [[{ start: '10:00', end: '09:00' }], [{ start: '08:00', end: '12:00' }, { start: '11:00', end: '13:00' }, { start: '13:00', end: '18:00' }], [], [], [], [], []] });
        expect(value.hours[0]).toEqual([]);
        expect(value.hours[1]).toEqual([{ start: '08:00', end: '12:00' }, { start: '13:00', end: '18:00' }]);
    });

    it('says what is missing before the agenda can offer slots', () => {
        expect(schedulingIssues(DEFAULT_SCHEDULING_SETTINGS)).toEqual([]);
        expect(schedulingIssues({ ...DEFAULT_SCHEDULING_SETTINGS, provider: 'simulated' })).toHaveLength(2);
        expect(schedulingIssues(settings)).toEqual([]);
    });
});

describe('Free slots', () => {
    it('converts wall-clock time in the organization time zone', () => {
        expect(new Date(zonedTimeToUtc(2025, 12, 1, 9, 0, 'America/Sao_Paulo')).toISOString()).toBe('2025-12-01T12:00:00.000Z');
        expect(new Date(zonedTimeToUtc(2025, 7, 1, 9, 0, 'Europe/Lisbon')).toISOString()).toBe('2025-07-01T08:00:00.000Z');
    });

    it('fills the open intervals by service length, for each professional of the service', () => {
        const slots = availableSlots(settings, { serviceId: 'aval', now: MONDAY_6AM });
        // 09:00 and 09:50 fit before 11:00 (10:40 would end at 11:30); two professionals; two Mondays in 8 days.
        expect(slots).toHaveLength(8);
        expect(slots[0]).toMatchObject({ start: '2025-12-01T12:00:00.000Z', end: '2025-12-01T12:50:00.000Z', professionalName: 'Ana Lima' });
        expect(new Set(slots.map((slot) => formatSlotHour(slot.start, settings.timeZone)))).toEqual(new Set(['09:00', '09:50']));
        expect(slots.some((slot) => slot.professionalId === 'carla')).toBe(false);
    });

    it('respects notice, busy periods and the chosen professional', () => {
        const at0830 = Date.UTC(2025, 11, 1, 11, 30);
        const busy = [{ professionalId: 'bruno', start: '2025-12-01T12:50:00.000Z', end: '2025-12-01T13:40:00.000Z' }];
        const today = availableSlots(settings, { serviceId: 'aval', now: at0830, busy }).filter((slot) => slot.start.startsWith('2025-12-01'));
        // With 2 hours of notice from 08:30, nothing before 10:30 is offered, and 09:50 is the last start of the day.
        expect(today).toEqual([]);
        const early = availableSlots(settings, { serviceId: 'aval', now: MONDAY_6AM, busy }).filter((slot) => slot.start.startsWith('2025-12-01'));
        expect(early.map((slot) => `${slot.professionalId} ${slot.start}`)).toEqual([
            'ana 2025-12-01T12:00:00.000Z', 'bruno 2025-12-01T12:00:00.000Z', 'ana 2025-12-01T12:50:00.000Z',
        ]);
        expect(availableSlots(settings, { serviceId: 'aval', professionalId: 'ana', now: MONDAY_6AM }).every((slot) => slot.professionalId === 'ana')).toBe(true);
        expect(availableSlots(settings, { serviceId: 'nope', now: MONDAY_6AM })).toEqual([]);
        expect(availableSlots(settings, { serviceId: 'aval', now: MONDAY_6AM, limit: 3 })).toHaveLength(3);
    });

    it('identifies a slot by professional and exact start only', () => {
        const ref = slotRef('ana', '2025-12-01T12:00:00.000Z');
        expect(parseSlotRef(ref)).toEqual({ professionalId: 'ana', start: '2025-12-01T12:00:00.000Z' });
        expect(parseSlotRef('ana@2025-12-01')).toBeNull();
        expect(parseSlotRef('@2025-12-01T12:00:00.000Z')).toBeNull();
        expect(parseSlotRef('a b@2025-12-01T12:00:00.000Z')).toBeNull();
        expect(parseSlotRef(42)).toBeNull();
    });

    it('groups by local day and writes readable lines', () => {
        const slots = availableSlots(settings, { serviceId: 'aval', now: MONDAY_6AM });
        const groups = groupSlotsByDay(slots, settings.timeZone);
        expect(groups).toHaveLength(2);
        expect(groups[0].day).toMatch(/^Segunda-feira, 1 de dezembro/);
        expect(slotsForAgent(slots, settings.timeZone).split('\n')[0]).toMatch(/^ref ana@2025-12-01T12:00:00\.000Z: seg\. 1 de dez\. às 09:00, Ana Lima, Avaliação inicial, livre toda semana$/);
        expect(slotsForAgent([], settings.timeZone)).toMatch(/Nenhum horário/);
        expect(appointmentLine('booked', slots[0], settings.timeZone, true, true)).toMatch(/^O assistente agendou: Avaliação inicial com Ana Lima, .+ \(agenda simulada\)\.$/);
        expect(bookingMessage(slots[0], settings.timeZone)).toMatch(/^Seu horário está marcado: Avaliação inicial com Ana Lima/);
    });
});

describe('Assistant scheduling', () => {
    it('only tells the assistant it can book when it has the tools', () => {
        expect(whatsappAgentNote()).toMatch(/não consulta nem altera a agenda/);
        const note = whatsappAgentNote(schedulingAgentNote(settings));
        expect(note).toMatch(/buscar_horarios/);
        expect(note).toMatch(/Só diga que está agendado depois que agendar_horario confirmar/);
        expect(note).toMatch(/remarcação, cancelamento/);
        expect(note).not.toMatch(/Carla Dias/);
    });

    it('re-checks the slot with the agenda and never books a simulated slot for a real contact', () => {
        const service = read('src/services/SchedulingService.ts');
        const book = service.slice(service.indexOf('static async book('), service.indexOf('private static async moveLead'));
        expect(book).toMatch(/SchedulingService\.search\(/);
        expect(book).toMatch(/found\.slots\.find\(\(item\) => item\.ref === input\.slotRef\)/);
        expect(book).toMatch(/provider\.simulated && !simulatedConversation/);
        expect(book.indexOf('provider.simulated && !simulatedConversation')).toBeLessThan(book.indexOf('provider.book('));
        const tools = service.slice(service.indexOf('static agentTools('));
        expect(tools).toMatch(/provider\.simulated && !conversation\.isSimulated\) return null/);
        expect(tools).toMatch(/!settings\.agentCanBook/);
        // Every statement is keyed by organization.
        for (const match of service.matchAll(/from\('(appointments|leads|omnichannel_conversations|app_settings)'\)[\s\S]*?;/g)) {
            // The scheduler reads every organization's agenda settings, then works per organization.
            if (match[0].includes("select('organization_id,value')")) continue;
            if (match[0].includes('.insert(') || match[0].includes('.upsert(')) expect(match[0]).toMatch(/organization_id/);
            else expect(match[0]).toMatch(/\.eq\('organization_id', organizationId\)/);
        }
    });

    it('keeps appointments server-only, one confirmed booking per slot, and in the LGPD export and erase', () => {
        const sql = read('supabase/migrations/20261202000000_platform_appointments.sql');
        expect(sql).toMatch(/ENABLE ROW LEVEL SECURITY/);
        expect(sql).toMatch(/REVOKE ALL ON TABLE public\.appointments FROM authenticated/);
        expect(sql).not.toMatch(/GRANT[^;]*TO (anon|authenticated)/);
        expect(sql).toMatch(/uq_appointments_confirmed_slot[\s\S]*\(organization_id, professional_id, starts_at\) WHERE status = 'confirmed'/);
        const leads = read('src/services/LeadService.ts');
        expect(leads.slice(leads.indexOf('static async exportLeadData'), leads.indexOf('static async eraseLeadData'))).toMatch(/from\('appointments'\)/);
        expect(leads.slice(leads.indexOf('static async eraseLeadData'), leads.indexOf('static async deleteLead'))).toMatch(/from\('appointments'\)\.delete\(\)/);
    });

    it('lets the inbox book only with leads:edit and saving the agenda only as an audited admin action', () => {
        const inbox = read('src/app/(dashboard)/atendimento/scheduling-actions.ts');
        expect(inbox).toMatch(/requirePermission\('leads:edit'\)/);
        expect(inbox).not.toMatch(/organizationId:\s*input/);
        const settingsActions = read('src/app/(dashboard)/settings/scheduling-actions.ts');
        expect(settingsActions).toMatch(/requireAuditedAdminAction\('scheduling\.save'\)/);
        expect(read('src/lib/admin-audit.ts')).toMatch(/'scheduling\.save': 'settings:manage_organization'/);
    });
});

describe('Appointment reminders', () => {
    it('keeps reminder settings in safe values', async () => {
        const { sanitizeSchedulingSettings: clean } = await import('../src/config/scheduling');
        expect(clean({ reminder: { enabled: true, hoursBefore: 24, templateName: ' Lembrete_Consulta ', templateLanguage: 'pt_BR' } }).reminder)
            .toEqual({ enabled: true, hoursBefore: 24, sendHour: 9, templateName: 'lembrete_consulta', templateLanguage: 'pt_BR' });
        expect(clean({ reminder: { enabled: 'yes', hoursBefore: 7, templateName: 'bad name!', templateLanguage: 'portuguese' } }).reminder)
            .toEqual({ enabled: false, hoursBefore: 24, sendHour: 9, templateName: null, templateLanguage: 'pt_BR' });
    });

    it('recognizes a short confirmation and nothing that asks to change', async () => {
        const { isAttendanceConfirmation } = await import('../src/config/scheduling');
        for (const text of ['Confirmo', 'confirmo!', 'Sim', 'sim, confirmado', 'CONFIRMADA', 'Confirmo, obrigada']) expect(isAttendanceConfirmation(text), text).toBe(true);
        for (const text of ['Não confirmo', 'quero remarcar', 'preciso cancelar', 'confirmo que não vou', 'Oi', '']) expect(isAttendanceConfirmation(text), text).toBe(false);
    });

    it('writes the reminder and the template values in the organization time zone', async () => {
        const { reminderMessage, reminderTemplateValues } = await import('../src/config/scheduling');
        const item = { start: '2025-12-01T12:00:00.000Z', serviceName: 'Avaliação inicial', professionalName: 'Ana Lima' };
        expect(reminderMessage(item, 'America/Sao_Paulo')).toMatch(/Avaliação inicial com Ana Lima, seg\. 1 de dez\. às 09:00\. Responda CONFIRMO/);
        expect(reminderTemplateValues(item, 'America/Sao_Paulo')).toEqual(['Avaliação inicial', 'Ana Lima', 'seg. 1 de dez. às 09:00']);
    });

    it('claims each reminder before sending and uses the template only outside the window', () => {
        const service = read('src/services/SchedulingService.ts');
        const send = service.slice(service.indexOf('static async sendReminders('), service.indexOf('static async sendAllReminders('));
        expect(send).toMatch(/\.is\('reminder_sent_at', null\)\.select\('id'\)/);
        expect(send.indexOf("reminder_status: 'sending'")).toBeLessThan(send.indexOf('WhatsAppService.sendAutomated('));
        const whatsapp = read('src/services/WhatsAppService.ts');
        const automated = whatsapp.slice(whatsapp.indexOf('static async sendAutomated('), whatsapp.indexOf('private static async handToTeam('));
        expect(automated).toMatch(/if \(conversation\.is_simulated\) sent = await simulatedProvider/);
        expect(automated).toMatch(/if \(inside \|\| line\.kind === 'evolution'\) sent = await WhatsAppService\.sendTextOn[\s\S]*else if \(message\.template\) sent = await WhatsAppService\.sendTemplateOn/);
        expect(whatsapp).toMatch(/SchedulingService\.noteContactReply\(organizationId, conversation\.id, inbound\.text\)/);
    });

    it('opens the scheduler route only with its secret, compared in constant time', () => {
        const route = read('src/app/api/cron/appointment-reminders/route.ts');
        expect(route).toMatch(/process\.env\.CRON_SECRET/);
        expect(route).toMatch(/secret\.length < 16/);
        expect(route).toMatch(/timingSafeEqual/);
        expect(read('.env.example')).toMatch(/^CRON_SECRET=$/m);
        expect(read('supabase/migrations/20261203000000_platform_appointment_reminders.sql')).toMatch(/idx_appointments_reminder_due/);
    });
});
