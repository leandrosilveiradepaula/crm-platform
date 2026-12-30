import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { receptionDraft, waitlistOfferTaskTitle } from '../src/config/reception-automation';
import { leadNextStep } from '../src/config/lead-next-step';

const source = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const HOUR = 3_600_000;
const format = (iso: string) => iso.slice(0, 16);

describe('Lista de espera: a Recepção escolhe quem recebe a vaga (A8)', () => {
    it('opens one slot and one alert for a freed time instead of a task for the first person', () => {
        const offer = source('src/services/WaitlistOfferService.ts');
        expect(offer).toContain("'waitlist_slot_open'");
        expect(offer).not.toContain('ServiceFlowService.task');
        expect(waitlistOfferTaskTitle({ start: '2026-12-10T13:00:00.000Z', serviceName: 'Psicoterapia', professionalName: 'Dra. Exemplo' }, format))
            .toBe('Oferecer a vaga de 2026-12-10T13:00 (Psicoterapia com Dra. Exemplo): 1º da lista de espera');
        expect(source('src/app/(dashboard)/atendimento/scheduling-actions.ts')).toContain('WaitlistOfferService.offerFreedTime(');
        expect(source('src/services/AppointmentChangeService.ts')).toContain('WaitlistOfferService.offerFreedTime(');
        expect(source('src/services/SchedulingService.ts')).toContain('WaitlistOfferService.offerFreedTime(');
    });
});

describe('Mensagens prontas para faltas e para quem pode voltar (A7, A9)', () => {
    it('writes a short message with the first name and no dates or values', () => {
        const missed = receptionDraft('faltou', 'Ana Teste (fictícia)')!;
        expect(missed.startsWith('Oi, Ana! Tudo bem?')).toBe(true);
        expect(missed).not.toMatch(/\d/);
        expect(receptionDraft('voltar', null)).toContain('Oi! Tudo bem?');
        expect(receptionDraft('qualquer', 'Ana')).toBeNull();
    });

    it('never sends by itself: the message waits in the box for Enviar, and "Quem pode voltar" only for who authorized', () => {
        const inbox = source('src/components/inbox/ServiceInbox.tsx');
        expect(inbox).toContain("useState(draft ?? '')");
        expect(inbox).toContain('Mensagem pronta: leia, corrija o que precisar e só depois aperte Enviar.');
        const today = source('src/components/today/TodayView.tsx');
        expect(today).toContain('item.authorized ? `/atendimento?lead=${item.leadId}&rascunho=voltar` : `/leads?lead=${item.leadId}`');
        expect(today).toContain('&rascunho=faltou');
    });
});

describe('Próximo passo na ficha (T6)', () => {
    const now = Date.parse('2026-12-10T12:00:00Z');
    const appt = (hours: number, changes: Record<string, unknown> = {}) => ({
        start: new Date(now + hours * HOUR).toISOString(), end: new Date(now + (hours + 1) * HOUR).toISOString(), status: 'confirmed' as const,
        attendance: null, payment: null, serviceName: 'Psicoterapia', professionalName: 'Dra. Exemplo', ...changes,
    });
    const step = (appointments: ReturnType<typeof appt>[], tasks: { title: string }[] = [], stageKind: 'open' | 'won' | 'lost' | 'closed' | null = 'open') =>
        leadNextStep({ stageKind, appointments: appointments as never, pendingTasks: tasks, format, now });

    it('picks the one most urgent thing', () => {
        expect(step([appt(48, { payment: 'pending' })])?.title).toBe('Confirmar o pagamento antecipado');
        expect(step([appt(-5)])?.title).toBe('Marcar se a pessoa veio');
        expect(step([appt(-48, { attendance: 'no_show' })])).toMatchObject({ title: 'Remarcar: a pessoa faltou', action: 'schedule' });
        expect(step([appt(-48, { attendance: 'attended' })], [{ title: 'Ligar' }])?.title).toBe('Fazer a tarefa: Ligar');
        expect(step([appt(48)])).toMatchObject({ tone: 'ok', action: null });
        expect(step([])).toMatchObject({ title: 'Agendar a primeira consulta', action: 'schedule' });
        expect(step([], [], 'lost')).toBeNull();
    });
});

describe('Falar em vez de digitar (T9)', () => {
    it('turns the voice into text in the box, with the inbox permission, and keeps no audio', () => {
        const actions = source('src/app/(dashboard)/atendimento/actions.ts');
        const body = actions.slice(actions.indexOf('export async function dictateInboxText('));
        expect(body).toContain("requirePermission('leads:edit')");
        expect(body).toContain("'message'");
        expect(body).not.toMatch(/storage|upload|insert\(/);
        const hook = source('src/components/inbox/useDictation.ts');
        expect(hook).not.toMatch(/sendInboxReply|localStorage/);
        expect(source('src/services/TranscriptionService.ts')).toContain("purpose: 'note' | 'message' = 'note'");
    });
});
