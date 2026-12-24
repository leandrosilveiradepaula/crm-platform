import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../src/lib/supabase/admin', () => ({ createAdminClient: () => { throw new Error('no database in this test'); } }));

import {
    appointmentChangeAgentNote, appointmentsForAgent, changeRequestLine, insideNoticePeriod, sanitizeAppointmentChangeMode, APPOINTMENT_CHANGE_TOOLS,
} from '../src/config/reception-automation';
import { sanitizeServiceAgentSettings } from '../src/config/service-agent';
import { doNowList } from '../src/config/today';
import { newlyWaiting, WAITING_ALERT_TEXT } from '../src/config/service-inbox';
import { AppointmentChangeService, mergeAgentTools } from '../src/services/AppointmentChangeService';
import { SchedulingService } from '../src/services/SchedulingService';
import { ServiceFlowService } from '../src/services/ServiceFlowService';
import { sanitizeSchedulingSettings } from '../src/config/scheduling';
import { sanitizePaymentSettings, type PaymentSettings } from '../src/config/payment';

const source = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const HOUR = 3_600_000;
const format = (iso: string) => iso.slice(0, 16);

describe('Remarcar e cancelar pelo assistente (A5/A6): rules', () => {
    it('is off by default and keeps only the three modes', () => {
        expect(sanitizeServiceAgentSettings(null).appointmentChanges).toBe('off');
        expect(sanitizeServiceAgentSettings({ appointmentChanges: 'auto' }).appointmentChanges).toBe('auto');
        expect(sanitizeAppointmentChangeMode('sempre')).toBe('off');
    });

    it('treats the free-cancellation period as the team\'s decision', () => {
        const now = Date.parse('2026-12-10T12:00:00Z');
        expect(insideNoticePeriod(new Date(now + 47 * HOUR).toISOString(), 48, now)).toBe(true);
        expect(insideNoticePeriod(new Date(now + 49 * HOUR).toISOString(), 48, now)).toBe(false);
        expect(insideNoticePeriod('not a date', 48, now)).toBe(true);
    });

    it('names every patient and asks which one when the phone has several', () => {
        const now = Date.parse('2026-12-10T12:00:00Z');
        const text = appointmentsForAgent([
            { ref: 'A1', patientName: 'Ana Teste', serviceName: 'Psicoterapia', professionalName: 'Dra. Exemplo', start: new Date(now + 10 * HOUR).toISOString() },
            { ref: 'A2', patientName: 'Davi Teste', serviceName: 'Avaliação', professionalName: 'Dr. Exemplo', start: new Date(now + 100 * HOUR).toISOString() },
        ], format, 48, now);
        expect(text).toContain('ref A1: Ana Teste');
        expect(text).toContain('remarcar só pela recepção');
        expect(text).toContain('mais de um paciente');
        expect(text.split('\n')[1]).not.toContain('dentro do prazo');
    });

    it('tells the model to confirm first and never to talk about charges', () => {
        expect(appointmentChangeAgentNote('off', true, 48)).toBeNull();
        const approve = appointmentChangeAgentNote('approve', false, 48)!;
        expect(approve).toContain(APPOINTMENT_CHANGE_TOOLS.request);
        expect(approve).not.toContain(APPOINTMENT_CHANGE_TOOLS.reschedule);
        expect(approve).toContain('Nunca fale em cobrança ou isenção. A regra é automática.');
        const auto = appointmentChangeAgentNote('auto', true, 24)!;
        expect(auto).toContain('confirmado=true depois do "sim"');
        expect(auto).toContain('menos de 24 horas');
        expect(auto).toContain('o motivo é obrigatório');
        expect(auto).not.toContain('Cobrança de falta');
        const charged = appointmentChangeAgentNote('auto', true, 24, 'Cancelamentos com menos de 24 horas geram cobrança.')!;
        expect(charged).toContain('Quer cancelar mesmo assim?');
        expect(charged).toContain('Cancelamentos com menos de 24 horas geram cobrança.');
        // Where the agenda may not change the assistant still never talks about charges.
        expect(appointmentChangeAgentNote('auto', false, 24, 'regra')).not.toContain('Cobrança de falta');
        // "auto" where the agenda may not change (real person, simulated agenda) behaves as "approve".
        expect(appointmentChangeAgentNote('auto', false, 48)).not.toContain(APPOINTMENT_CHANGE_TOOLS.reschedule);
    });

    it('writes the request for the team', () => {
        expect(changeRequestLine('cancel', { patientName: 'Ana Teste', serviceName: 'Psicoterapia', start: '2026-12-11T13:00:00.000Z' }, format, 'viagem', 'notice'))
            .toContain('Está dentro do prazo de cancelamento');
    });
});

describe('Remarcar e cancelar pelo assistente (A5/A6): tools', () => {
    afterEach(() => vi.restoreAllMocks());
    const now = Date.now();
    const scheduling = sanitizeSchedulingSettings({ provider: 'simulated' });
    const item = (hours: number, ref = 'A1') => ({
        ref, id: `appt-${ref}`, leadId: 'lead-1', serviceId: 'svc-1', professionalId: 'prof-1', patientName: 'Ana Teste', serviceName: 'Psicoterapia',
        professionalName: 'Dra. Exemplo', start: new Date(now + hours * HOUR).toISOString(),
    });
    const setup = (mode: 'approve' | 'auto', items: ReturnType<typeof item>[], blocked: string | null = null, payment: PaymentSettings | null = null) => {
        vi.spyOn(AppointmentChangeService, 'upcoming').mockResolvedValue(items);
        vi.spyOn(SchedulingService, 'blockedReason').mockReturnValue(blocked);
        vi.spyOn(AppointmentChangeService, 'registerRequest').mockResolvedValue(undefined);
        const task = vi.spyOn(ServiceFlowService, 'task').mockResolvedValue(undefined);
        const reschedule = vi.spyOn(SchedulingService, 'reschedule').mockResolvedValue({ ok: false, message: 'not expected' });
        const cancel = vi.spyOn(SchedulingService, 'cancel').mockResolvedValue({ ok: true });
        const changes = AppointmentChangeService.agentTools('org-1', { id: 'conv-1', leadId: 'lead-1', isSimulated: true }, { mode, scheduling, payment })!;
        return { changes, task, reschedule, cancel };
    };

    it('in "A recepção aprova" only lists and records requests, and hands over', async () => {
        const { changes, task, cancel } = setup('approve', [item(100)]);
        expect(changes.tools.definitions.map((tool) => tool.name)).toEqual([APPOINTMENT_CHANGE_TOOLS.list, APPOINTMENT_CHANGE_TOOLS.request]);
        await changes.tools.run(APPOINTMENT_CHANGE_TOOLS.request, { agendamento: 'a1', tipo: 'cancel', preferencia: 'viagem' });
        expect(task).toHaveBeenCalledTimes(1);
        expect(AppointmentChangeService.registerRequest).toHaveBeenCalledWith('org-1', expect.objectContaining({ id: 'appt-A1', leadId: 'lead-1' }), 'cancel',
            { type: 'agent' }, 'Pedido do paciente ao assistente: viagem');
        expect(cancel).not.toHaveBeenCalled();
        expect(changes.handoffNote()).toContain('Pedido para cancelar a consulta de Ana Teste');
    });

    it('in "A IA faz sozinha" cancels only after the yes and the reason, and leaves a task', async () => {
        const { changes, cancel, task } = setup('auto', [item(100), item(10, 'A2')]);
        const refused = await changes.tools.run(APPOINTMENT_CHANGE_TOOLS.cancel, { agendamento: 'A1', motivo_categoria: 'Viagem', confirmado: false });
        expect(refused.isError).toBe(true);
        expect(cancel).not.toHaveBeenCalled();
        // The reason is required: without it nothing is cancelled.
        const noReason = await changes.tools.run(APPOINTMENT_CHANGE_TOOLS.cancel, { agendamento: 'A1', confirmado: true });
        expect(noReason.isError).toBe(true);
        expect((await changes.tools.run(APPOINTMENT_CHANGE_TOOLS.cancel, { agendamento: 'A1', motivo_categoria: 'Paciente não disse', confirmado: true })).isError).toBe(true);
        expect(cancel).not.toHaveBeenCalled();
        await changes.tools.run(APPOINTMENT_CHANGE_TOOLS.cancel, { agendamento: 'A1', confirmado: true, motivo_categoria: 'Viagem', motivo: 'vou viajar a trabalho' });
        // The reason the person gave goes with it; their words only for administrators.
        expect(cancel).toHaveBeenCalledWith('org-1', 'appt-A1', 'Viagem', { leadId: 'lead-1', by: { type: 'agent' }, note: 'vou viajar a trabalho', decision: undefined });
        // The reception gets a task for every cancellation the assistant makes.
        expect(task).toHaveBeenCalledTimes(1);
        expect(task.mock.calls[0][2]).toContain('Cancelada pelo assistente');
        expect(task.mock.calls[0][2]).toContain('Viagem');
        expect(changes.handoffNote()).toBeNull();
        // Inside the free period without a known charge rule: a request for the team, never a cancellation.
        await changes.tools.run(APPOINTMENT_CHANGE_TOOLS.cancel, { agendamento: 'A2', confirmado: true, motivo_categoria: 'Viagem' });
        expect(cancel).toHaveBeenCalledTimes(1);
        expect(task).toHaveBeenCalledTimes(2);
        expect(changes.handoffNote()).toContain('prazo de cancelamento');
    });

    it('cancels inside the free period under the clinic charge rule and tells the task', async () => {
        const payment = sanitizePaymentSettings({ cancellation: { enabled: true, freeHours: 48 } });
        const { changes, cancel, task } = setup('auto', [item(10)], null, payment);
        cancel.mockResolvedValueOnce({ ok: true, charged: true });
        const done = await changes.tools.run(APPOINTMENT_CHANGE_TOOLS.cancel, { agendamento: 'A1', confirmado: true, motivo_categoria: 'Viagem' });
        expect(cancel).toHaveBeenCalledWith('org-1', 'appt-A1', 'Viagem', expect.objectContaining({ decision: { expectedCharged: true } }));
        expect(done.text).toContain('cobrança');
        expect(task.mock.calls[0][2]).toContain('Cobrança de falta aplicada');
        // The database refused (for example a payment to settle): the team decides.
        cancel.mockResolvedValueOnce({ ok: false, message: 'x' });
        await changes.tools.run(APPOINTMENT_CHANGE_TOOLS.cancel, { agendamento: 'A1', confirmado: true, motivo_categoria: 'Viagem' });
        expect(changes.handoffNote()).toContain('A agenda não confirmou');
    });

    it('does not claim a failed request was recorded', async () => {
        const { changes, task } = setup('approve', [item(24)]);
        vi.mocked(AppointmentChangeService.registerRequest).mockRejectedValueOnce(new Error('failed'));
        expect((await changes.tools.run(APPOINTMENT_CHANGE_TOOLS.request, { agendamento: 'A1', tipo: 'cancel' })).isError).toBe(true);
        expect(task).not.toHaveBeenCalled();
        expect(changes.handoffNote()).toBeNull();
    });

    it('reschedules only to a time of the same professional', async () => {
        const { changes, reschedule } = setup('auto', [item(100)]);
        const other = await changes.tools.run(APPOINTMENT_CHANGE_TOOLS.reschedule, { agendamento: 'A1', ref: `prof-2@${new Date(now + 200 * HOUR).toISOString()}`, confirmado: true });
        expect(other.isError).toBe(true);
        expect(reschedule).not.toHaveBeenCalled();
    });

    it('falls back to requests where booking is blocked (real person, simulated agenda)', () => {
        const { changes } = setup('auto', [item(100)], 'A agenda simulada só agenda contatos do simulador.');
        expect(changes.tools.definitions.map((tool) => tool.name)).not.toContain(APPOINTMENT_CHANGE_TOOLS.cancel);
    });

    it('is wired into the assistant next to the booking and flow tools', () => {
        const merged = mergeAgentTools(
            { definitions: [{ name: 'a', input_schema: { type: 'object' } }], run: async () => ({ text: 'from a' }) },
            null,
            { definitions: [{ name: 'b', input_schema: { type: 'object' } }], run: async () => ({ text: 'from b' }) },
        )!;
        expect(merged.definitions.map((tool) => tool.name)).toEqual(['a', 'b']);
        return expect(merged.run('b', {})).resolves.toEqual({ text: 'from b' });
    });

    it('passes the request to the team after the reply', () => {
        const whatsapp = source('src/services/WhatsAppService.ts');
        expect(whatsapp).toContain('mergeAgentTools(flow?.tools ?? schedulingTools, changes?.tools)');
        expect(whatsapp).toContain('changes?.handoffNote()');
    });
});

describe('Hoje "Fazer agora" (T2)', () => {
    it('puts late conversations first, then tasks, reminders and missed appointments, each with a verb', () => {
        const items = doNowList({
            waiting: [
                { id: 'c1', contactName: 'Bia Teste', channel: 'whatsapp', lastMessage: 'oi', minutes: 3, late: false, assignedName: null, leadId: null },
                { id: 'c2', contactName: 'Caio Teste', channel: 'whatsapp', lastMessage: null, minutes: 40, late: true, assignedName: null, leadId: null },
            ],
            tasks: [{ id: 't1', title: 'Ligar para Ana', leadId: 'l1', leadName: 'Ana Teste', dueDate: '2026-12-01', priority: 'high' }],
            tomorrow: [{ state: 'pending' }, { state: 'sent' }],
            noShows: [{ appointmentId: 'a1', leadId: 'l2', leadName: 'Davi Teste', start: '2026-12-01T13:00:00Z', serviceName: 'Psicoterapia', professionalName: 'Dra. Exemplo' }],
            today: '2026-12-03',
            waitingLabel: (minutes) => `${minutes} min`,
        });
        expect(items.map((item) => item.label)).toEqual(['Responder Caio Teste', 'Responder Bia Teste', 'Ligar para Ana', 'Enviar lembretes de amanhã', 'Remarcar Davi Teste']);
        expect(items[2].late).toBe(true);
        expect(source('src/components/today/TodayView.tsx')).toContain('{simple && <DoNowPanel');
    });
});

describe('Pix na mensagem do agendamento (A10), desfazer (T7) e aviso com som (T8)', () => {
    it('sends the payment instructions with the booking message', () => {
        expect(source('src/app/(dashboard)/atendimento/scheduling-actions.ts')).toContain("bookingMessage(result.slot, result.timeZone) + (result.paymentNote ? `\\n\\n${result.paymentNote}` : '')");
    });

    it('offers Desfazer right after Veio or Faltou and moves the person back only when that marking moved them', () => {
        // Undo goes through the charge warning before clearing the mark.
        expect(source('src/components/agenda/AgendaView.tsx')).toContain("action: { label: 'Desfazer', onClick: () => void undo() }");
        const scheduling = source('src/services/SchedulingService.ts');
        expect(scheduling).toContain("row.attendance === 'attended' && attendance !== 'attended'");
        expect(scheduling).toContain('last.to_status !== status');
    });

    it('alerts about new waiting conversations without the name or the message', () => {
        const list = [
            { id: 'old', status: 'pending', handledBy: 'human', assignedTo: null },
            { id: 'new', status: 'pending', handledBy: 'human', assignedTo: null },
            { id: 'ai', status: 'active', handledBy: 'agent', assignedTo: null },
            { id: 'other', status: 'pending', handledBy: 'human', assignedTo: 'someone-else' },
        ] as const;
        expect(newlyWaiting(new Set(['old']), list, 'me')).toEqual(['new']);
        expect(Object.values(WAITING_ALERT_TEXT).join(' ')).not.toMatch(/\$\{|contactName|lastMessage/);
        expect(source('src/components/inbox/useWaitingAlert.ts')).not.toMatch(/contactName|lastMessage|content/);
    });
});
