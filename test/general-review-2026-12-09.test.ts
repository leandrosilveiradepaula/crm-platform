import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { auditIp, describeAuditAction, describeAuditDetails, isAuditUserId } from '../src/config/audit-labels';
import { tomorrowReminders, type TodayAppointment } from '../src/config/today';
import { careFlows } from '../src/config/care-flows';
import { DEFAULT_SCHEDULING_SETTINGS } from '../src/config/scheduling';

const read = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');

describe('Avaliação geral 09/12: Auditoria em português', () => {
    it('translates administrative codes and table changes', () => {
        expect(describeAuditAction('admin.scheduling.save.authorized_attempt')).toBe('Salvou a configuração da Agenda');
        expect(describeAuditAction('admin.something.new.authorized_attempt')).toBe('Mudou uma configuração');
        expect(describeAuditAction('profiles Updated')).toBe('Perfil de usuário alterado');
        expect(describeAuditAction('Algo já em português')).toBe('Algo já em português');
    });

    it('hides technical details, empty addresses and recognizes user ids', () => {
        expect(describeAuditDetails('Administrative action authorized at server boundary; outcome not asserted')).toBeNull();
        expect(describeAuditDetails('Updated record ID: abc')).toBeNull();
        expect(describeAuditDetails('Convite para Ana')).toBe('Convite para Ana');
        expect(auditIp('0.0.0.0')).toBeNull();
        expect(auditIp('15.228.207.250')).toBe('15.228.207.250');
        expect(isAuditUserId('C0CF4F43-DA8C-4F6E-AE5D-825BDCC5F5D7')).toBe(true);
        expect(isAuditUserId('SYSTEM/UNKNOWN')).toBe(false);
    });
});

describe('Avaliação geral 09/12: Hoje lê a agenda oficial', () => {
    const appointment = (id: string, start: string): TodayAppointment => ({
        id, leadId: null, leadName: 'Paciente', start, end: start, status: 'confirmed', serviceName: 'Psicoterapia', professionalName: 'Aline',
    } as unknown as TodayAppointment);

    it('times read from the Clínica Total never ask for a CRM reminder', () => {
        const list = tomorrowReminders([appointment('a', '2026-12-10T11:00:00Z'), appointment('b', '2026-12-10T10:00:00Z')], true);
        expect(list.map((item) => item.state)).toEqual(['external', 'external']);
        expect(list.map((item) => item.appointmentId)).toEqual(['b', 'a']);
        expect(tomorrowReminders([appointment('a', '2026-12-10T11:00:00Z')])[0].state).toBe('pending');
    });

    it('Hoje and the indicators use the same reading as the Agenda screen', () => {
        expect(read('src/app/(dashboard)/hoje/actions.ts')).toContain('SchedulingService.agendaBetween(organizationId, scheduling, range.from, range.to');
        expect(read('src/app/(dashboard)/leads/actions.ts')).toContain('SchedulingService.agendaBetween(organizationId, scheduling, new Date(now).toISOString()');
    });
});

describe('Avaliação geral 09/12: nomes e telas', () => {
    it('the automatic flow of the assistant no longer has the name of the guided flow', () => {
        const flows = careFlows({
            agendaReady: true, inactivityWatched: ['Novo contato'], inactivityExit: 'Não agendou', returnMonths: 3, assistantReady: true,
            agentCanBook: false, channelConnected: true, dailyRunLabel: '9h', reminder: DEFAULT_SCHEDULING_SETTINGS.reminder, inactivityDays: null,
        });
        expect(flows.find((flow) => flow.key === 'first-contact')?.name).toBe('Assistente responde no WhatsApp');
    });

    it('Segurança shows no example devices and really changes the password', () => {
        const tab = read('src/components/settings/SecurityTab.tsx');
        expect(tab).not.toContain('iPhone 14');
        expect(tab).not.toContain('alert(');
        expect(tab).toContain('changeOwnPassword');
        const action = read('src/app/(dashboard)/settings/password-actions.ts');
        expect(action).toContain('requireSessionContext');
        expect(action).toContain('signInWithPassword');
    });

    it('a clinic does not see the sales vocabulary nor the temperature', () => {
        expect(read('src/app/(dashboard)/settings/client-page.tsx')).toContain('{!care && <TabsContent value="vocabulary"');
        expect(read('src/components/leads/LeadDrawer.tsx')).toContain('{!care && (');
        expect(read('src/app/(dashboard)/leads/client-page.tsx')).not.toContain('Filtrar por temperatura');
    });
});
