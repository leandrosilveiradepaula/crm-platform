/**
 * Alert center: who receives what, and the texts. Pure (no I/O) so the rules are testable.
 *
 * Roles here are the STORED names (Recepção is "vendedor"). An alert carries no patient data:
 * titles and bodies are generic, the link opens the screen where the person is shown by the
 * organization's own privacy setting.
 */
export type AlertSeverity = 'info' | 'warning' | 'urgent';

export const ALERT_KINDS = ['conversation_waiting'] as const;
export type AlertKind = (typeof ALERT_KINDS)[number];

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
    href: string | null;
    seen: boolean;
    escalated: boolean;
    createdAt: string;
}

/** Roles that also receive an alert once it was escalated. */
export const ESCALATION_ROLES = ['admin', 'manager'] as const;

/** Most alerts a person sees at once in the panel. */
export const ALERT_PANEL_LIMIT = 50;

/** Minutes without an answer before a waiting conversation also reaches the manager and the administrator. */
export const CONVERSATION_ESCALATION_MINUTES = 15;

export const CONVERSATION_WAITING_ALERT = {
    kind: 'conversation_waiting' as const,
    audience: ['vendedor'] as string[],
    severity: 'warning' as AlertSeverity,
    title: 'Conversa esperando resposta',
    body: 'Um paciente escreveu e ainda não foi respondido.',
};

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

export function alertView(alert: AlertRow): AlertView {
    return {
        id: alert.id, kind: alert.kind, severity: alert.severity, title: alert.title, body: alert.body,
        // Only an in-app path is ever offered as a link.
        href: alert.href && alert.href.startsWith('/') && !alert.href.startsWith('//') ? alert.href : null,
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
