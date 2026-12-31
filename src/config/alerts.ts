/**
 * Alert center: who receives what, and the texts. Pure (no I/O) so the rules are testable.
 *
 * Roles here are the STORED names (Recepção is "vendedor"). An alert carries no patient data:
 * titles and bodies are generic, the link opens the screen where the person is shown by the
 * organization's own privacy setting.
 */
export type AlertSeverity = 'info' | 'warning' | 'urgent';

/**
 * Every alert kind: who receives it, how serious it is, its generic text, where "Abrir" goes and how many
 * minutes it may wait before the manager and the administrator also get it. The minutes are defaults, not
 * choices of the clinic yet. No text carries a value, a message or a diagnosis.
 */
export interface AlertKindConfig {
    audience: string[];
    severity: AlertSeverity;
    title: string;
    body: string;
    escalateMinutes: number;
    /** Fixed path of "Abrir"; null when it depends on the alert (the conversation). */
    href: string | null;
    /** The panel adds the patient's name, as the clinic's agenda-alert setting allows. */
    showsPatient: boolean;
}

export const ALERT_KIND_CONFIG = {
    conversation_waiting: {
        audience: ['vendedor'], severity: 'warning', title: 'Conversa esperando resposta',
        body: 'Um paciente escreveu e ainda não foi respondido.', escalateMinutes: 15, href: null, showsPatient: true,
    },
    pix_receipt: {
        audience: ['finance', 'admin'], severity: 'warning', title: 'Comprovante Pix para conferir',
        body: 'Um paciente enviou um comprovante. Confira no extrato e confirme o pagamento.', escalateMinutes: 240, href: '/financeiro/comprovantes', showsPatient: true,
    },
    pix_proof_not_found: {
        audience: ['finance', 'admin'], severity: 'warning', title: 'Comprovante sem crédito no extrato',
        body: 'O extrato importado cobre a data do comprovante e não tem um crédito desse valor. Confira no banco e fale com o paciente.',
        escalateMinutes: 240, href: '/financeiro/comprovantes', showsPatient: true,
    },
    appointment_missed: {
        audience: ['vendedor'], severity: 'warning', title: 'Paciente faltou',
        body: 'Veja se é preciso falar com o paciente e remarcar.', escalateMinutes: 120, href: '/agenda', showsPatient: true,
    },
    appointment_cancelled: {
        audience: ['vendedor'], severity: 'warning', title: 'Paciente cancelou uma consulta',
        body: 'O horário ficou livre. Veja se há quem encaixar ou remarcar.', escalateMinutes: 120, href: '/agenda', showsPatient: true,
    },
    reminder_failed: {
        audience: ['vendedor'], severity: 'warning', title: 'Lembrete de consulta não enviado',
        body: 'Avise o paciente por outro meio.', escalateMinutes: 60, href: '/agenda', showsPatient: true,
    },
    survey_failed: {
        audience: ['vendedor'], severity: 'info', title: 'Pesquisa de satisfação não enviada',
        body: 'O envio será tentado de novo; confira se o paciente tem WhatsApp.', escalateMinutes: 60, href: '/hoje', showsPatient: true,
    },
    charge_send_failed: {
        audience: ['finance'], severity: 'warning', title: 'Cobrança Pix sem envio confirmado',
        body: 'A mensagem pode não ter saído. Confira a conversa antes de enviar de novo pela tela de cobranças.', escalateMinutes: 60, href: '/financeiro/saldos', showsPatient: true,
    },
    payout_send_failed: {
        audience: ['finance', 'admin'], severity: 'warning', title: 'Aviso de repasse não enviado',
        body: 'O profissional não recebeu o aviso. Envie de novo na tela de repasses.', escalateMinutes: 60, href: '/financeiro/repasses', showsPatient: false,
    },
    payout_unpriced: {
        audience: ['finance', 'admin'], severity: 'warning', title: 'Sessões sem valor antes do fechamento do repasse',
        body: 'Há sessões atendidas sem valor registrado. Registre o valor na Agenda antes do fechamento: depois dele, a sessão fica fora do repasse.',
        escalateMinutes: 1440, href: '/financeiro/repasses', showsPatient: false,
    },
    billing_job_failed: {
        audience: ['finance', 'admin'], severity: 'warning', title: 'Rotina financeira não concluiu',
        body: 'A rotina automática de cobrança ou de repasse falhou. Confira a tela antes de seguir.', escalateMinutes: 240, href: '/financeiro/saldos', showsPatient: false,
    },
    survey_low_score: {
        audience: ['admin'], severity: 'warning', title: 'Paciente deu nota baixa na pesquisa',
        body: 'Veja a resposta e fale com o paciente. Ao tratar, o aviso some de Hoje também.', escalateMinutes: 480, href: '/hoje', showsPatient: true,
    },
    agenda_closed: {
        audience: ['vendedor'], severity: 'warning', title: 'Horário fechado com pacientes marcados',
        body: 'Um profissional fechou a agenda. Avise os pacientes e remarque.', escalateMinutes: 240, href: '/hoje', showsPatient: false,
    },
    waitlist_slot_open: {
        audience: ['vendedor'], severity: 'info', title: 'Vaga aberta para a lista de espera',
        body: 'Um horário ficou livre e há pacientes na lista de espera que cabem nele. Abra a Agenda e escolha quem recebe a oferta.',
        escalateMinutes: 240, href: '/agenda', showsPatient: false,
    },
    waitlist_offer_accepted: {
        audience: ['vendedor'], severity: 'info', title: 'Paciente aceitou a vaga oferecida',
        body: 'O horário já foi marcado. Confira na Agenda.', escalateMinutes: 480, href: '/agenda', showsPatient: true,
    },
    patient_risk: {
        audience: ['vendedor', 'admin'], severity: 'urgent', title: 'Paciente pode estar em risco',
        body: 'Abra a conversa e siga o protocolo da clínica agora.', escalateMinutes: 15, href: null, showsPatient: true,
    },
} as const satisfies Record<string, AlertKindConfig>;
export type AlertKind = keyof typeof ALERT_KIND_CONFIG;

/** The kind of every alert raised by a rule of the clinic (Configurações → Regras de alerta). Its text comes from the rule's trigger. */
export const RULE_ALERT_KIND = 'rule_alert';

/** Whether the panel adds the patient's name (by the clinic's privacy setting) to alerts of this kind. */
export function alertShowsPatient(kind: string): boolean {
    return kind === RULE_ALERT_KIND || Boolean((ALERT_KIND_CONFIG as Record<string, AlertKindConfig | undefined>)[kind]?.showsPatient);
}

/** Kinds that Hoje already lists in its own blocks (conversations to answer, misses, closed agenda, surveys). */
export const ALERT_KINDS_LISTED_ON_TODAY: readonly string[] = ['conversation_waiting', 'appointment_missed', 'agenda_closed', 'survey_low_score', 'survey_failed'];

export interface AlertRow {
    id: string;
    kind: string;
    audience: string[];
    audience_user_ids: string[];
    severity: AlertSeverity;
    title: string;
    body: string | null;
    href: string | null;
    ref: string;
    lead_id: string | null;
    seen_at: string | null;
    escalated_at: string | null;
    created_at: string;
}

/** What the screens receive: no role lists, no user ids. */
export interface AlertView {
    id: string;
    kind: string;
    severity: AlertSeverity;
    title: string;
    body: string | null;
    /** Patient label by the clinic's privacy setting; null when the alert is not about a patient. */
    patient: string | null;
    href: string | null;
    seen: boolean;
    escalated: boolean;
    createdAt: string;
}

/** Roles that also receive an alert once it was escalated. */
export const ESCALATION_ROLES = ['admin', 'manager'] as const;

/** Most alerts a person sees at once in the panel. */
export const ALERT_PANEL_LIMIT = 50;

export function alertVisibleTo(alert: Pick<AlertRow, 'audience' | 'audience_user_ids' | 'escalated_at'>, role: string | null | undefined, userId: string): boolean {
    if (role && alert.audience.includes(role)) return true;
    if (alert.audience_user_ids.includes(userId)) return true;
    return Boolean(alert.escalated_at) && (ESCALATION_ROLES as readonly string[]).includes(role || '');
}

const SEVERITY_ORDER: Record<AlertSeverity, number> = { urgent: 0, warning: 1, info: 2 };

/** Urgent first, then the oldest: what waited longest comes up. */
export function sortAlerts<T extends Pick<AlertRow, 'severity' | 'created_at'>>(alerts: T[]): T[] {
    return [...alerts].sort((a, b) =>
        (SEVERITY_ORDER[a.severity] ?? 1) - (SEVERITY_ORDER[b.severity] ?? 1) || a.created_at.localeCompare(b.created_at));
}

/**
 * "Abrir" only where the person's profile can open it: the therapist reaches their own agenda only and the
 * financial profile only the financial pages. Only an in-app path is ever offered as a link.
 */
export function alertHrefFor(role: string | null | undefined, href: string | null): string | null {
    if (!href || !href.startsWith('/') || href.startsWith('//')) return null;
    if (role === 'therapist') return href.startsWith('/minha-agenda') ? href : null;
    if (role === 'finance') return href.startsWith('/financeiro') ? href : null;
    return href;
}

export function alertView(alert: AlertRow, role: string | null | undefined = null, patient: string | null = null): AlertView {
    return {
        id: alert.id, kind: alert.kind, severity: alert.severity, title: alert.title, body: alert.body, patient,
        href: alertHrefFor(role, alert.href),
        seen: Boolean(alert.seen_at), escalated: Boolean(alert.escalated_at), createdAt: alert.created_at,
    };
}

/** "há 5 min", "há 2 h", "há 3 dias" for the panel. */
export function alertAge(createdAt: string, now: number = Date.now()): string {
    const minutes = Math.max(0, Math.floor((now - Date.parse(createdAt)) / 60_000));
    if (!Number.isFinite(minutes)) return '';
    if (minutes < 1) return 'agora';
    if (minutes < 60) return `há ${minutes} min`;
    const hours = Math.floor(minutes / 60);
    if (hours < 24) return `há ${hours} h`;
    const days = Math.floor(hours / 24);
    return `há ${days} ${days === 1 ? 'dia' : 'dias'}`;
}
