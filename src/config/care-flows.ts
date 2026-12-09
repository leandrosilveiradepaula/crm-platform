/**
 * Fluxos: the automatic steps the clinic already runs, drawn as flows.
 * Nothing here adds a new integration; each flow reads the settings that
 * drive it (agenda reminders, the journey's "no answer" rule, the virtual
 * assistant) and says whether it is on.
 */

import { reminderTimingLabel, type ReminderSettings } from './scheduling';

export type CareFlowKey = 'first-contact' | 'confirmation' | 'no-answer' | 'comeback' | 'no-show';
export type CareFlowStepKind = 'trigger' | 'wait' | 'action' | 'branch' | 'outcome';
export type CareFlowState = 'on' | 'off' | 'setup';

export interface CareFlowStep {
    kind: CareFlowStepKind;
    title: string;
    detail?: string;
    /** Two outcomes of a branch: "yes" and "no". */
    branches?: { label: string; title: string }[];
}

export interface CareFlow {
    key: CareFlowKey;
    name: string;
    summary: string;
    state: CareFlowState;
    stateNote: string;
    steps: CareFlowStep[];
    /** Where the team changes what the flow uses. */
    settingsHref: string;
    settingsLabel: string;
}

export interface CareFlowFacts {
    reminder: ReminderSettings;
    /** The agenda is set up (services, professionals, simulated or real calendar). */
    agendaReady: boolean;
    inactivityDays: number | null;
    /** Journey stages the "no answer" rule watches, and where it moves people. */
    inactivityWatched: string[];
    inactivityExit: string | null;
    returnMonths: number | null;
    /** The assistant has a working AI key. */
    assistantReady: boolean;
    agentCanBook: boolean;
    channelConnected: boolean;
    /** Wall-clock hour (e.g. "9h") of the daily run in the clinic's time zone. */
    dailyRunLabel: string;
    /** Calls arrive every hour (external scheduler), so any send hour works. */
    hourlyRuns?: boolean;
}

/** Reminder lead times offered by the flows page; the daily run counts them in days. */
export const CARE_FLOW_REMINDER_HOURS = [24, 48, 12] as const;

/** Wall-clock hour of a daily job that runs at `utcHour`:00 UTC, in a time zone ("9h"). */
export function dailyRunLabel(utcHour: number, timeZone: string, now = Date.now()): string {
    const day = new Date(now);
    const at = Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), day.getUTCDate(), utcHour, 0);
    try {
        const parts = new Intl.DateTimeFormat('pt-BR', { timeZone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).formatToParts(new Date(at));
        const hour = Number(parts.find((part) => part.type === 'hour')?.value);
        const minute = parts.find((part) => part.type === 'minute')?.value || '00';
        return minute === '00' ? `${hour}h` : `${hour}h${minute}`;
    } catch {
        return `${utcHour}h UTC`;
    }
}

export function careFlows(facts: CareFlowFacts): CareFlow[] {
    const run = `na rodada diária das ${facts.dailyRunLabel}`;
    const timing = reminderTimingLabel(facts.reminder.hoursBefore);

    const sendAt = `às ${facts.reminder.sendHour ?? 9}h`;
    const offSchedule = !facts.hourlyRuns && `${facts.reminder.sendHour ?? 9}h` !== facts.dailyRunLabel;
    const confirmation: CareFlow = {
        key: 'confirmation',
        name: 'Confirmação de presença',
        summary: 'Lembra a pessoa do horário e registra quando ela confirma.',
        state: !facts.agendaReady ? 'setup' : facts.reminder.enabled ? 'on' : 'off',
        stateNote: !facts.agendaReady ? 'Configure a agenda para ligar.'
            : facts.reminder.enabled
                ? (offSchedule ? `${timing}, ${sendAt}, se o agendador de hora em hora estiver ligado; sem ele, sai ${run}.` : `${timing}, ${sendAt}, sozinho, sem a equipe.`)
                : 'Desligado: ninguém recebe lembrete.',
        steps: [
            { kind: 'trigger', title: 'Horário agendado', detail: 'Pela equipe, pela ficha ou pelo assistente virtual.' },
            { kind: 'wait', title: `${timing}, ${sendAt}`, detail: 'Automático, todos os dias, para todos os agendados do dia seguinte. Cada pessoa recebe um lembrete só.' },
            {
                kind: 'action', title: 'Envia o lembrete no WhatsApp',
                detail: facts.reminder.templateName
                    ? `Fora da janela de 24 horas usa o modelo aprovado "${facts.reminder.templateName}".`
                    : 'Fora da janela de 24 horas precisa de um modelo aprovado pela Meta.',
            },
            {
                kind: 'branch', title: 'A pessoa respondeu "Confirmo"?',
                branches: [
                    { label: 'Sim', title: 'Marca presença confirmada na agenda' },
                    { label: 'Não', title: 'Aparece em Hoje → Amanhã para a equipe ligar' },
                ],
            },
        ],
        settingsHref: '/settings?tab=scheduling&area=reminder',
        settingsLabel: 'Agenda',
    };

    const firstContact: CareFlow = {
        key: 'first-contact',
        name: 'Assistente responde no WhatsApp',
        summary: 'O assistente virtual responde na hora e passa para a equipe quando precisa. Os roteiros de cada caso ficam na aba Atendimento.',
        state: facts.assistantReady ? 'on' : 'setup',
        stateNote: facts.assistantReady
            ? (facts.channelConnected ? 'Respondendo no WhatsApp.' : 'Em teste: responde no simulador.')
            : 'Falta a chave de IA do assistente.',
        steps: [
            { kind: 'trigger', title: 'Chega uma mensagem nova', detail: 'WhatsApp, inclusive anúncios do Instagram que abrem o WhatsApp.' },
            { kind: 'action', title: 'Cria ou atualiza a pessoa na Jornada', detail: `Entra em "${facts.inactivityWatched[0] || 'Novo contato'}", com a origem registrada.` },
            { kind: 'action', title: 'O assistente responde', detail: facts.agentCanBook ? 'Tira dúvidas e agenda sozinho.' : 'Tira dúvidas; o agendamento fica com a equipe.' },
            {
                kind: 'branch', title: 'Pediu uma pessoa ou caiu num assunto sensível?',
                branches: [
                    { label: 'Sim', title: 'Passa para a equipe e pausa o assistente' },
                    { label: 'Não', title: 'O assistente segue a conversa' },
                ],
            },
        ],
        settingsHref: '/assistente',
        settingsLabel: 'Agente IA',
    };

    const noAnswer: CareFlow = {
        key: 'no-answer',
        name: 'Contato sem resposta',
        summary: 'Tira da fila quem parou de responder, sem apagar nada.',
        state: facts.inactivityDays ? 'on' : 'off',
        stateNote: facts.inactivityDays ? `Depois de ${facts.inactivityDays} dias sem resposta, ${run}.` : 'Desligado: ninguém sai da fila sozinho.',
        steps: [
            { kind: 'trigger', title: 'A pessoa parou de responder', detail: facts.inactivityWatched.length ? `Em ${facts.inactivityWatched.map((label) => `"${label}"`).join(' ou ')}, depois da última mensagem da equipe ou do assistente.` : 'Depois da última mensagem da equipe ou do assistente.' },
            { kind: 'wait', title: facts.inactivityDays ? `${facts.inactivityDays} dias sem resposta` : 'Prazo a escolher' },
            { kind: 'outcome', title: `Vai para "${facts.inactivityExit || 'Não agendou'}"`, detail: 'Com o motivo registrado na ficha. Se voltar a escrever, retorna à fila.' },
        ],
        settingsHref: '/leads',
        settingsLabel: 'Jornada',
    };

    const comeback: CareFlow = {
        key: 'comeback',
        name: 'Quem volta a escrever',
        summary: 'Recoloca na fila quem tinha saído e voltou a chamar.',
        state: 'on',
        stateNote: 'Sempre ligado.',
        steps: [
            { kind: 'trigger', title: 'Escreve alguém que tinha saído da jornada', detail: 'Por exemplo, em "Não agendou" ou com o atendimento encerrado.' },
            { kind: 'outcome', title: 'Volta para a primeira etapa da jornada', detail: 'O motivo antigo sai da ficha (fica no histórico) e a conversa avisa a equipe.' },
        ],
        settingsHref: '/leads',
        settingsLabel: 'Jornada',
    };

    const noShow: CareFlow = {
        key: 'no-show',
        name: 'Falta e retorno',
        summary: 'Lembra a equipe de quem faltou e de quem pode voltar.',
        state: facts.agendaReady ? 'on' : 'setup',
        stateNote: facts.agendaReady
            ? (facts.returnMonths ? `Retorno sugerido após ${facts.returnMonths} meses de alta.` : 'Faltas aparecem em Hoje.')
            : 'Configure a agenda para ligar.',
        steps: [
            { kind: 'trigger', title: 'A equipe marca "Faltou" na agenda' },
            { kind: 'action', title: 'Aparece em Hoje → Faltas', detail: 'Com o botão Remarcar.' },
            ...(facts.returnMonths ? [{ kind: 'outcome' as const, title: `Depois de ${facts.returnMonths} meses de alta, sugere contato de retorno` }] : []),
        ],
        settingsHref: '/hoje',
        settingsLabel: 'Hoje',
    };

    return [firstContact, confirmation, noAnswer, comeback, noShow];
}

export const CARE_FLOW_STATE_LABELS: Record<CareFlowState, string> = { on: 'Ligado', off: 'Desligado', setup: 'Falta configurar' };
