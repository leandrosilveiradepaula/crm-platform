/**
 * "Próximo passo" on the patient record (T6): the one thing the reception
 * should do now for this person, from the appointments, the open tasks and
 * the journey step. Pure; the record shows it with one button.
 */
import type { AppointmentView } from './scheduling';

export type LeadNextStepAction = 'schedule' | 'agenda' | 'tasks' | null;

export interface LeadNextStep {
    tone: 'urgent' | 'todo' | 'ok';
    title: string;
    detail: string | null;
    action: LeadNextStepAction;
}

export function leadNextStep(input: {
    stageKind: 'open' | 'won' | 'lost' | 'closed' | null;
    appointments: readonly Pick<AppointmentView, 'start' | 'end' | 'status' | 'attendance' | 'payment' | 'serviceName' | 'professionalName'>[];
    pendingTasks: readonly { title: string; dueDate?: string | null }[];
    format: (iso: string) => string;
    now?: number;
}): LeadNextStep | null {
    const now = input.now ?? Date.now();
    const confirmed = input.appointments.filter((item) => item.status === 'confirmed').sort((a, b) => a.start.localeCompare(b.start));
    const upcoming = confirmed.find((item) => Date.parse(item.start) > now) ?? null;
    const past = confirmed.filter((item) => Date.parse(item.start) <= now);
    const last = past[past.length - 1] ?? null;
    const what = (item: { serviceName: string; professionalName: string; start: string }) => `${item.serviceName} com ${item.professionalName}, ${input.format(item.start)}`;

    if (upcoming?.payment === 'pending') return { tone: 'urgent', title: 'Confirmar o pagamento antecipado', detail: what(upcoming), action: 'agenda' };
    if (last && !last.attendance && Date.parse(last.end) <= now) return { tone: 'todo', title: 'Marcar se a pessoa veio', detail: what(last), action: 'agenda' };
    if (!upcoming && last?.attendance === 'no_show') return { tone: 'urgent', title: 'Remarcar: a pessoa faltou', detail: what(last), action: 'schedule' };
    const task = [...input.pendingTasks].sort((a, b) => (a.dueDate ?? '9').localeCompare(b.dueDate ?? '9'))[0];
    if (task) return { tone: 'todo', title: `Fazer a tarefa: ${task.title}`, detail: input.pendingTasks.length > 1 ? `e mais ${input.pendingTasks.length - 1}` : null, action: 'tasks' };
    if (upcoming) return { tone: 'ok', title: 'Nada a fazer agora', detail: `Próxima consulta: ${what(upcoming)}`, action: null };
    if (input.stageKind === 'open') return { tone: 'todo', title: 'Agendar a primeira consulta', detail: null, action: 'schedule' };
    return null;
}
