import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
    CLINICA_TOTAL_BASE_URL, clinicaTotalAppointments, clinicaTotalDateRange, clinicaTotalFreeWindows, clinicaTotalInstant, clinicaTotalKeyHint,
    clinicaTotalName, clinicaTotalProfessionals, clinicaTotalSlotKinds, clinicaTotalSlotMinutes, looksLikeClinicaTotalKey, type ClinicaTotalHourRow,
} from '../src/config/clinica-total';
import { agendaItems, type AgendaDay } from '../src/config/agenda';
import { sanitizeSchedulingSettings } from '../src/config/scheduling';

const read = (file: string) => readFileSync(file, 'utf8');
const TZ = 'America/Sao_Paulo';
// Tuesdays (dia_semana 3) 50-minute slots for professional 101.
const hours: ClinicaTotalHourRow[] = [
    { codigo_profissional: 101, dia_semana: 3, hora_inicial: '08:00', hora_final: '12:00', intervalo: 50 },
    { codigo_profissional: 101, dia_semana: 3, hora_inicial: '13:00', hora_final: '18:00', intervalo: 30 },
];
const context = { timeZone: TZ, hours, professionals: [{ id: 'ana', name: 'Ana Lima', clinicaTotalId: 101 }] };
const row = (extra: Record<string, unknown> = {}) => ({
    codigo_agenda: 1, data_hora_inicio: '2026-12-08T08:00:00.000Z', codigo_profissional: 101, nome_profissional: 'ANA LIMA',
    nome_cliente: 'MARIA DA SILVA', nome_servico: 'PSICOTERAPIA INDIVIDUAL', nome_filial: 'WINNICOTT', atendido: null, confirmado_pelo_cliente: null, cancelado_pelo_cliente: null, ...extra,
});

describe('Clínica Total: reading the API answers', () => {
    it('reads the date as the clinic local time, although it ends in Z', () => {
        // 08:00 in São Paulo is 11:00 UTC.
        expect(new Date(clinicaTotalInstant('2026-12-08T08:00:00.000Z', TZ)!).toISOString()).toBe('2026-12-08T11:00:00.000Z');
        expect(clinicaTotalInstant('ontem', TZ)).toBeNull();
        expect(clinicaTotalInstant(null, TZ)).toBeNull();
    });

    it('takes the slot length from the professional hours, else 50 minutes', () => {
        expect(clinicaTotalSlotMinutes(hours, 101, 2, '08:00')).toBe(50);
        expect(clinicaTotalSlotMinutes(hours, 101, 2, '14:00')).toBe(30);
        expect(clinicaTotalSlotMinutes(hours, 999, 2, '08:00')).toBe(50);
    });

    it('maps appointments read-only, with presence and the linked professional', () => {
        const mapped = clinicaTotalAppointments([
            row({ atendido: 'S' }),
            row({ codigo_agenda: 2, data_hora_inicio: '2026-12-08T09:00:00.000Z', atendido: 'N', confirmado_pelo_cliente: 'S' }),
            row({ codigo_agenda: 3, codigo_profissional: 202, nome_profissional: 'BRUNO DOS REIS', nome_servico: null, especialidade: 'PSICOLOGIA' }),
        ], context);
        const [came, missed, other] = ['ct-1', 'ct-2', 'ct-3'].map((id) => mapped.find((item) => item.id === id));
        expect(came).toMatchObject({
            id: 'ct-1', source: 'clinica_total', status: 'confirmed', attendance: 'attended', professionalId: 'ana', professionalName: 'Ana Lima',
            leadId: null, leadName: 'Maria da Silva', serviceName: 'Psicoterapia Individual', unit: 'Winnicott',
            start: '2026-12-08T11:00:00.000Z', end: '2026-12-08T11:50:00.000Z',
        });
        expect(missed).toMatchObject({ attendance: 'no_show', contactConfirmed: true });
        expect(other).toMatchObject({ professionalId: 'ct-202', professionalName: 'Bruno dos Reis', serviceName: 'Psicologia', attendance: null });
        expect(clinicaTotalAppointments([row({ data_hora_inicio: 'x' }), { foo: 1 } as never], context)).toEqual([]);
    });

    it('free slots become free windows from now on and replace the computed ones', () => {
        const now = Date.parse('2026-12-08T11:30:00.000Z');
        const free = clinicaTotalFreeWindows([row(), row({ codigo_agenda: 5, data_hora_inicio: '2026-12-08T10:00:00.000Z' })], context, now);
        expect(free).toEqual([{ professionalId: 'ana', professionalName: 'Ana Lima', start: '2026-12-08T13:00:00.000Z', end: '2026-12-08T13:50:00.000Z', unit: 'Winnicott' }]);
        const settings = sanitizeSchedulingSettings({ provider: 'clinica_total', timeZone: TZ });
        const day: AgendaDay = { date: '2026-12-08', weekday: 2, from: Date.parse('2026-12-08T03:00:00.000Z'), to: Date.parse('2026-12-09T03:00:00.000Z'), open: true, isToday: true };
        const items = agendaItems(settings, day, [], { now, showFree: true, free });
        expect(items.map((item) => item.kind)).toEqual(['free']);
    });

    it('tells a one-off hole from a time free every week by the weeks around it', () => {
        // Ana: patient every Tuesday 08:00 (1 and 15 Dec), free on 8 Dec at 08:00 = cancellation of that date only.
        // 09:00 on 8 Dec has nobody in the weeks around = free every week.
        const booked = clinicaTotalAppointments([
            row({ codigo_agenda: 10, data_hora_inicio: '2026-12-01T08:00:00.000Z' }),
            row({ codigo_agenda: 11, data_hora_inicio: '2026-12-15T08:00:00.000Z' }),
            // Same time on another weekday does not count.
            row({ codigo_agenda: 12, data_hora_inicio: '2026-12-09T09:00:00.000Z' }),
        ], context);
        const free = clinicaTotalFreeWindows([
            row({ codigo_agenda: 20, data_hora_inicio: '2026-12-08T08:00:00.000Z' }),
            row({ codigo_agenda: 21, data_hora_inicio: '2026-12-08T09:00:00.000Z' }),
        ], context, Date.parse('2026-12-01T00:00:00.000Z'));
        expect(clinicaTotalSlotKinds(free, booked, TZ).map((item) => [item.start, item.kind])).toEqual([
            ['2026-12-08T11:00:00.000Z', 'single_date'],
            ['2026-12-08T12:00:00.000Z', 'every_week'],
        ]);
    });

    it('reads two weeks before and after the free slots to classify them', () => {
        const service = read('src/services/ClinicaTotalService.ts');
        expect(service).toContain('clinicaTotalSlotKinds(free, all, settings.timeZone)');
        expect(service).toContain('CLINICA_TOTAL_WEEKS_AROUND * 7 * 86_400_000');
        expect(read('src/components/agenda/AgendaView.tsx')).toContain("{kind ? SLOT_KIND_LABELS[kind] : 'Vaga no Clínica Total'}");
    });

    it('lists professionals by name and covers the dates of a range', () => {
        expect(clinicaTotalProfessionals([{ codigo_pessoa: 2, nome: 'ZECA', especialidade: '' }, { codigo_pessoa: 1, nome: 'ANA LIMA', especialidade: 'PSICOLOGIA' }, { codigo_pessoa: 1, nome: 'dup' }, { nome: 'sem código' }]))
            .toEqual([{ code: 1, name: 'Ana Lima', specialty: 'Psicologia' }, { code: 2, name: 'Zeca', specialty: '' }]);
        expect(clinicaTotalDateRange('2026-12-07T03:00:00.000Z', '2026-12-14T03:00:00.000Z', TZ)).toEqual({ de: '2026-12-07', ate: '2026-12-13' });
        expect(clinicaTotalName('  JOÃO  DE SOUZA ')).toBe('João de Souza');
    });

    it('links each CRM professional to one Clínica Total code at most once', () => {
        const settings = sanitizeSchedulingSettings({
            professionals: [{ id: 'ana', name: 'Ana', clinicaTotalId: 101 }, { id: 'bia', name: 'Bia', clinicaTotalId: 101 }, { id: 'caio', name: 'Caio', clinicaTotalId: 'x' }],
        });
        expect(settings.professionals.map((item) => item.clinicaTotalId)).toEqual([101, null, null]);
    });

    it('keeps the key out of sight', () => {
        expect(looksLikeClinicaTotalKey('abc12345')).toBe(true);
        expect(looksLikeClinicaTotalKey('abc 12345')).toBe(false);
        expect(clinicaTotalKeyHint('abc12345')).toBe('45');
    });
});

describe('Clínica Total: only reads, key encrypted', () => {
    it('the service only sends GET to the documented paths, with the key in the Apikey header', () => {
        const service = read('src/services/ClinicaTotalService.ts');
        expect(CLINICA_TOTAL_BASE_URL).toBe('https://api.clinicatotal.com.br/v1/integracoes/chatbot');
        expect(service).toContain("method: 'GET'");
        expect(service).not.toMatch(/method: '(POST|PUT|PATCH|DELETE)'/);
        expect(service).not.toMatch(/agendamento|desmarcacao/);
        expect(service).toContain('headers: { Apikey: apiKey');
        expect(service).toContain('sealSecret(key)');
        // Only active professionals are offered to link.
        expect(service).toContain("{ pessoa_profissional: 'S', ativo: 'S' }");
        // Booking through the provider stays refused.
        expect(read('src/services/SchedulingService.ts')).toContain("throw new Error('CLINICA_TOTAL_NOT_CONNECTED')");
    });

    it('only administrators manage the key, and every change is audited', () => {
        const actions = read('src/app/(dashboard)/settings/clinica-total-actions.ts');
        expect(actions.match(/requireAuditedAdminAction\('scheduling\.clinica_total\.manage'\)/g)).toHaveLength(3);
        expect(actions).toContain("requirePermission('settings:manage_organization')");
        expect(actions).not.toMatch(/api_key_ciphertext|openSecret/);
        expect(read('src/lib/admin-audit.ts')).toContain("'scheduling.clinica_total.manage': 'settings:manage_organization'");
    });

    it('the table is server-only', () => {
        const sql = read('supabase/migrations/20261219000000_platform_clinica_total_connection.sql');
        expect(sql).toContain('ENABLE ROW LEVEL SECURITY');
        expect(sql).toContain('REVOKE ALL ON TABLE public.clinica_total_connection FROM authenticated');
        expect(sql).toContain('REVOKE ALL ON TABLE public.clinica_total_connection FROM anon');
    });

    it('agendas show Clínica Total appointments without presence or change buttons', () => {
        expect(read('src/components/agenda/AgendaView.tsx')).toContain("const external = appointment.source === 'clinica_total';");
        expect(read('src/components/agenda/MyAgendaView.tsx')).toContain("item.status === 'confirmed' && item.source !== 'clinica_total'");
        // Server actions accept only CRM appointment ids (UUID), never a "ct-" one.
        expect(read('src/app/(dashboard)/minha-agenda/actions.ts')).toContain("!UUID.test(appointmentId)");
    });
});
