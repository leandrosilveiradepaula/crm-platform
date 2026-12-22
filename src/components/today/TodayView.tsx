'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { useRouter } from 'next/navigation';
import { AlertTriangle, ArrowRight, BellRing, Bot, CalendarClock, CalendarDays, CalendarPlus, Check, CircleCheckBig, ClipboardList, Clock, MessagesSquare, RotateCcw, Route, Sun, UserMinus, UserX } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SchedulingSheet } from '@/components/inbox/SchedulingSheet';
import { SurveyTodayPanel } from './SurveyTodayPanel';
import { OnlineSwitchPanel } from './OnlineSwitchPanel';
import { cn } from '@/lib/utils';
import { INBOX_CHANNEL_LABELS, formatWaiting } from '@/config/service-inbox';
import { TODAY_LIMITS, doNowList, todayAgendaPreview, tomorrowPreview, type DoNowItem, type TomorrowReminderState } from '@/config/today';
import { useReceptionMode } from '@/components/providers/WorkspaceLayoutProvider';
import { sendTomorrowReminders, setNoShowReason } from '@/app/(dashboard)/hoje/actions';
import { NO_SHOW_REASONS } from '@/config/agenda-insights';
import { ATTENDANCE_RULES, type PatientAlert } from '@/config/attendance-insights';
import { ThemeSelect } from '@/components/ui/theme/ThemeComponents';
import type { TodayOverview } from '@/app/(dashboard)/hoje/actions';

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part.charAt(0).toUpperCase()).join('') || '?';

function useClock(serverNow: string) {
    const [now, setNow] = useState(() => Date.parse(serverNow));
    useEffect(() => {
        const timer = window.setInterval(() => setNow(Date.now()), 60_000);
        return () => window.clearInterval(timer);
    }, []);
    return now;
}

function Panel({ title, meta, href, linkLabel, children, region }: { title: string; meta?: string; href?: string; linkLabel?: string; children: React.ReactNode; region: string }) {
    return (
        <section aria-labelledby={`today-${region}`} data-qa-region={`today-${region}`} className="flex min-w-0 flex-col rounded-[var(--radius-panel)] border border-border bg-card shadow-card-ui">
            <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 pb-3 pt-4">
                <h2 id={`today-${region}`} className="ds-type-section-title font-semibold text-foreground">{title}</h2>
                {meta && <span className="ds-type-label text-muted-foreground">{meta}</span>}
                {href && linkLabel && (
                    <Link href={href} className="focus-ring ml-auto inline-flex items-center gap-1 rounded-[var(--radius-control)] ds-type-label font-semibold text-primary hover:underline">
                        {linkLabel}<ArrowRight className="size-3.5" aria-hidden="true" />
                    </Link>
                )}
            </header>
            <div className="flex-1">{children}</div>
        </section>
    );
}

function Empty({ children }: { children: React.ReactNode }) {
    return <p className="border-t border-border px-4 py-6 text-center ds-type-body text-muted-foreground">{children}</p>;
}

const REMINDER_BADGE: Record<TomorrowReminderState, { label: string; className: string }> = {
    pending: { label: 'Sem lembrete', className: 'bg-muted text-muted-foreground' },
    failed: { label: 'Lembrete não enviado', className: 'bg-warning-subtle text-warning-readable' },
    sent: { label: 'Lembrete enviado', className: 'bg-primary/10 text-primary' },
    confirmed: { label: 'Confirmou', className: 'bg-success-subtle text-success-readable' },
    external: { label: '', className: '' },
};

/** Tomorrow's appointments and one button to send the reminders that are still missing. */
function TomorrowPanel({ overview, time }: { overview: TodayOverview; time: (iso: string) => string }) {
    const router = useRouter();
    const [sending, setSending] = useState(false);
    const items = overview.tomorrow;
    const preview = items ? tomorrowPreview(items) : null;
    const pending = items?.filter((item) => item.state === 'pending').length ?? 0;
    const external = overview.agendaSource === 'clinica_total';
    const send = async () => {
        setSending(true);
        try {
            const result = await sendTomorrowReminders();
            if (!result.success) toast.error(result.error);
            else if (result.sent === 0 && result.failed === 0) toast.info('Todos os lembretes de amanhã já tinham saído.');
            else if (result.failed === 0) toast.success(result.sent === 1 ? '1 lembrete enviado.' : `${result.sent} lembretes enviados.`);
            else toast.warning(`${result.sent} enviados, ${result.failed} não enviados. O motivo aparece na conversa de cada pessoa.`);
            router.refresh();
        } finally {
            setSending(false);
        }
    };
    return (
        <Panel region="tomorrow" title="Amanhã" meta={items ? `${items.length} ${items.length === 1 ? 'horário' : 'horários'}` : undefined} href="/agenda" linkLabel="Abrir agenda">
            {!items ? <Empty>Não foi possível carregar a agenda de amanhã agora.</Empty>
                : items.length === 0 ? <Empty>Nenhum horário marcado para amanhã.</Empty> : (
                    <>
                        {external ? (
                            <p className="border-t border-border px-4 py-2.5 ds-type-label text-muted-foreground">Lida do Clínica Total. O lembrete desses horários não sai pelo CRM.</p>
                        ) : (
                        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-2.5">
                            <span className="ds-type-label text-muted-foreground">
                                {pending === 0 ? 'Todos já receberam lembrete ou confirmaram.' : `${pending} ${pending === 1 ? 'pessoa ainda sem lembrete' : 'pessoas ainda sem lembrete'}.`}
                            </span>
                            <Button type="button" size="sm" disabled={sending || pending === 0} onClick={() => void send()}>
                                <BellRing className="h-4 w-4" /> {sending ? 'Enviando…' : 'Enviar lembretes'}
                            </Button>
                        </div>
                        )}
                        {preview && preview.remainingCount > 0 && (
                            <p className="border-t border-border px-4 py-2 ds-type-label text-muted-foreground">
                                Mostrando os {preview.appointments.length} primeiros de {items.length} horários. Abra a agenda para ver os demais.
                            </p>
                        )}
                        <ul>
                            {preview?.appointments.map((item) => (
                                <li key={item.appointmentId} className="grid grid-cols-[3rem_minmax(0,1fr)] items-center gap-3 border-t border-border px-4 py-2.5">
                                    <span className="ds-type-body font-semibold tabular-nums text-muted-foreground">{time(item.start)}</span>
                                    <span className="min-w-0">
                                        <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                            {item.leadId ? <Link href={`/leads?lead=${item.leadId}`} className="focus-ring truncate rounded-[var(--radius-control)] ds-type-body font-semibold text-foreground hover:underline">{item.leadName}</Link>
                                                : <span className="truncate ds-type-body font-semibold text-foreground">{item.leadName}</span>}
                                            {item.state !== 'external' && <span className={cn('shrink-0 rounded-full px-2 ds-type-metadata font-semibold', REMINDER_BADGE[item.state].className)}>{REMINDER_BADGE[item.state].label}</span>}
                                        </span>
                                        <span className="block truncate ds-type-label text-muted-foreground">{item.serviceName} com {item.professionalName}</span>
                                    </span>
                                </li>
                            ))}
                        </ul>
                    </>
                )}
        </Panel>
    );
}

/**
 * "Fazer agora": the reception's whole day in one numbered list, each line
 * starting with what to do and one button. The full panels stay below.
 */
function DoNowPanel({ overview, onRebook }: { overview: TodayOverview; onRebook: (item: { leadId: string; leadName: string }) => void }) {
    const router = useRouter();
    const [sending, setSending] = useState(false);
    const items = doNowList({
        waiting: overview.conversations?.waiting ?? null, tasks: overview.tasks, tomorrow: overview.tomorrow, noShows: overview.noShows,
        today: overview.today, waitingLabel: formatWaiting,
    });
    const sendReminders = async () => {
        setSending(true);
        try {
            const result = await sendTomorrowReminders();
            if (!result.success) toast.error(result.error);
            else if (result.failed === 0) toast.success(result.sent === 1 ? '1 lembrete enviado.' : `${result.sent} lembretes enviados.`);
            else toast.warning(`${result.sent} enviados, ${result.failed} não enviados. O motivo aparece na conversa de cada pessoa.`);
            router.refresh();
        } finally {
            setSending(false);
        }
    };
    const action = (item: DoNowItem) => {
        const big = 'h-11 shrink-0 px-4';
        if (item.kind === 'reply') return <Button asChild className={big}><Link href={`/atendimento?conversa=${item.conversationId}`}><MessagesSquare className="h-4 w-4" /> Responder</Link></Button>;
        if (item.kind === 'task') return <Button asChild variant="outline" className={big}><Link href={item.leadId ? `/leads?lead=${item.leadId}` : '/activities'}><ClipboardList className="h-4 w-4" /> Abrir</Link></Button>;
        if (item.kind === 'reminders') return <Button type="button" variant="outline" className={big} disabled={sending} onClick={() => void sendReminders()}><BellRing className="h-4 w-4" /> {sending ? 'Enviando…' : 'Enviar'}</Button>;
        return (
            <span className="flex shrink-0 flex-wrap gap-2">
                <Button asChild variant="outline" className={big}><Link href={`/atendimento?lead=${item.leadId}&rascunho=faltou`}><MessagesSquare className="h-4 w-4" /> Mensagem pronta</Link></Button>
                <Button type="button" variant="outline" className={big} onClick={() => onRebook({ leadId: item.leadId, leadName: item.leadName })}><CalendarClock className="h-4 w-4" /> Remarcar</Button>
            </span>
        );
    };
    return (
        <section aria-labelledby="today-do-now" data-qa-region="today-do-now" className="rounded-[var(--radius-panel)] border-2 border-primary/30 bg-card shadow-card-ui">
            <header className="flex flex-wrap items-baseline gap-x-3 px-4 pb-3 pt-4">
                <h2 id="today-do-now" className="ds-type-section-title font-semibold text-foreground">Fazer agora</h2>
                <span className="ds-type-label text-muted-foreground">{items.length ? 'De cima para baixo. O mais urgente está em primeiro.' : ''}</span>
            </header>
            {items.length === 0 ? (
                <p className="flex items-center justify-center gap-2 border-t border-border px-4 py-6 ds-type-body text-muted-foreground">
                    <CircleCheckBig className="size-5 text-success-readable" aria-hidden="true" /> Tudo em dia. A IA está cuidando das conversas.
                </p>
            ) : (
                <ol>
                    {items.map((item, index) => (
                        <li key={item.key} className="flex flex-wrap items-center gap-3 border-t border-border px-4 py-3">
                            <span aria-hidden="true" className={cn('flex size-8 shrink-0 items-center justify-center rounded-full ds-type-body font-bold tabular-nums',
                                item.late ? 'bg-destructive-subtle text-destructive-readable' : 'bg-primary/10 text-primary')}>{index + 1}</span>
                            <span className="min-w-[12rem] flex-1">
                                <span className="block ds-type-body font-semibold text-foreground">{item.label}{item.late && <span className="ml-2 rounded-full bg-destructive-subtle px-2 ds-type-metadata font-semibold text-destructive-readable">Atrasado</span>}</span>
                                <span className="block truncate ds-type-label text-muted-foreground">{item.detail}</span>
                            </span>
                            {action(item)}
                        </li>
                    ))}
                </ol>
            )}
        </section>
    );
}

/** "Motivo da falta": picked after talking to the person; saves at once. */
function NoShowReason({ appointmentId, initial }: { appointmentId: string; initial: string | null }) {
    const [value, setValue] = useState(initial || '');
    const [saving, setSaving] = useState(false);
    const save = async (next: string) => {
        const previous = value;
        setValue(next);
        setSaving(true);
        try {
            const result = await setNoShowReason(appointmentId, next || null);
            if (!result.success) { setValue(previous); toast.error(result.error); }
            else toast.success(next ? 'Motivo da falta registrado.' : 'Motivo da falta removido.');
        } catch {
            setValue(previous);
            toast.error('Não foi possível salvar o motivo.');
        } finally {
            setSaving(false);
        }
    };
    return (
        <span className="mt-1.5 flex items-center gap-2">
            <label htmlFor={`no-show-reason-${appointmentId}`} className="ds-type-label text-muted-foreground">Motivo</label>
            <ThemeSelect id={`no-show-reason-${appointmentId}`} value={value} disabled={saving} onChange={(event) => void save(event.target.value)} className="h-8 w-auto max-w-full">
                <option value="">Ainda não sei</option>
                {NO_SHOW_REASONS.map((reason) => <option key={reason} value={reason}>{reason}</option>)}
            </ThemeSelect>
        </span>
    );
}

/** One patient who needs attention, with a ready message and a button to book. */
function AlertRow({ item, onBook }: { item: PatientAlert; onBook: (item: { leadId: string; leadName: string }) => void }) {
    const risk = item.kind === 'risk';
    return (
        <li className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-2.5">
            <span className="flex min-w-[12rem] flex-1 items-start gap-3">
                <span className={cn('mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full', risk ? 'bg-warning-subtle text-warning-readable' : 'bg-muted text-muted-foreground')} aria-hidden="true">
                    {risk ? <AlertTriangle className="size-4" /> : <UserMinus className="size-4" />}
                </span>
                <span className="min-w-0">
                    <Link href={`/leads?lead=${item.leadId}`} className="focus-ring block truncate rounded-[var(--radius-control)] ds-type-body font-semibold text-foreground hover:underline">{item.leadName}</Link>
                    <span className="block ds-type-label text-muted-foreground">{item.detail}{item.professionalName ? ` · com ${item.professionalName}` : ''}</span>
                    {item.topReason && <span className="block ds-type-label text-muted-foreground">Motivo mais comum: {item.topReason}</span>}
                </span>
            </span>
            <span className="flex shrink-0 gap-2">
                <Button asChild size="sm" variant="outline">
                    <Link href={`/atendimento?lead=${item.leadId}&rascunho=${risk ? 'risco' : 'sumiu'}`}><MessagesSquare className="h-4 w-4" /> Mensagem pronta</Link>
                </Button>
                <Button type="button" size="sm" variant="outline" onClick={() => onBook({ leadId: item.leadId, leadName: item.leadName })}>
                    <CalendarPlus className="h-4 w-4" /> Agendar
                </Button>
            </span>
        </li>
    );
}

/** "Paciente em risco" and "Sumiu": who may be about to stop, so the reception can talk to them first. */
function PatientAlertsPanel({ alerts, onBook }: { alerts: TodayOverview['alerts']; onBook: (item: { leadId: string; leadName: string }) => void }) {
    return (
        <div className="grid gap-4 lg:grid-cols-2" data-qa-region="today-patient-alerts">
            <Panel region="risk" title="Pacientes em risco" meta={`cancelaram ou faltaram em metade das sessões dos últimos 2 meses`}>
                {!alerts ? <Empty>Não foi possível carregar agora.</Empty>
                    : alerts.risk.length === 0 ? <Empty>Ninguém com muitos cancelamentos ou faltas.</Empty> : (
                        <ul>{alerts.risk.map((item) => <AlertRow key={item.leadId} item={item} onBook={onBook} />)}</ul>
                    )}
            </Panel>
            <Panel region="gone" title="Sumiram" meta={`em acompanhamento, sem vir há ${ATTENDANCE_RULES.goneDays / 7} semanas ou mais e sem horário marcado`}>
                {!alerts ? <Empty>Não foi possível carregar agora.</Empty>
                    : alerts.gone.length === 0 ? <Empty>Ninguém sumiu.</Empty> : (
                        <ul>{alerts.gone.map((item) => <AlertRow key={item.leadId} item={item} onBook={onBook} />)}</ul>
                    )}
            </Panel>
        </div>
    );
}

/**
 * Service layout home: who waits for the team, who comes today and where the
 * journey stalled. Every block links to the screen where the work happens.
 */
export function TodayView({ overview }: { overview: TodayOverview }) {
    const now = useClock(overview.serverNow);
    const router = useRouter();
    const [rebooking, setRebooking] = useState<{ leadId: string; leadName: string } | null>(null);
    const simple = useReceptionMode();
    const rawDate = new Intl.DateTimeFormat('pt-BR', { timeZone: overview.timeZone, weekday: 'long', day: 'numeric', month: 'long' }).format(new Date(now));
    const dateLabel = rawDate.charAt(0).toUpperCase() + rawDate.slice(1);
    const missedAt = (iso: string) => new Intl.DateTimeFormat('pt-BR', { timeZone: overview.timeZone, weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
    const monthYear = (iso: string) => new Intl.DateTimeFormat('pt-BR', { timeZone: overview.timeZone, month: 'short', year: 'numeric' }).format(new Date(iso));
    const time = (iso: string) => new Intl.DateTimeFormat('pt-BR', { timeZone: overview.timeZone, hour: '2-digit', minute: '2-digit' }).format(new Date(iso));
    const conversations = overview.conversations;
    const appointments = overview.appointments;
    const agendaPreview = todayAgendaPreview(appointments ?? [], now);

    const pulse = [
        { label: 'esperando a equipe', value: conversations?.waitingCount, tone: conversations && conversations.lateCount > 0 ? 'late' : 'plain' },
        { label: 'com o assistente', value: conversations?.withAssistant, tone: 'plain' },
        { label: 'horários hoje', value: overview.agendaConfigured ? appointments?.length : undefined, tone: 'plain' },
        { label: `novos em ${TODAY_LIMITS.sourceDays} dias`, value: overview.newLeads, tone: 'plain' },
    ].filter((item) => typeof item.value === 'number');

    return (
        <div className="space-y-5 pb-6 pt-5" data-qa-region="today">
            <div className="flex flex-col gap-4 xl:flex-row xl:items-end xl:justify-between">
                <div className="flex items-center gap-3">
                    <span aria-hidden="true" className="hidden size-10 shrink-0 items-center justify-center rounded-[var(--radius-control)] border border-border bg-surface-subtle text-foreground sm:flex">
                        <Sun className="size-5" />
                    </span>
                    <div className="min-w-0 space-y-0.5">
                        <h1 className="ds-type-page-title ds-care-page-title font-semibold text-foreground">{overview.greeting}{overview.userName ? `, ${overview.userName}` : ''}</h1>
                        <p className="ds-type-label font-medium text-muted-foreground first-letter:uppercase">{dateLabel}</p>
                    </div>
                </div>
                <ul aria-label="Resumo do dia" className="flex flex-wrap gap-2">
                    {pulse.map((item) => (
                        <li key={item.label} className={cn('flex items-baseline gap-2 rounded-[var(--radius-control)] border px-3 py-1.5',
                            item.tone === 'late' ? 'border-destructive/30 bg-destructive-subtle' : 'border-border bg-card')}>
                            <span className={cn('ds-type-section-title font-bold tabular-nums', item.tone === 'late' ? 'text-destructive-readable' : 'text-foreground')}>{item.value}</span>
                            <span className="ds-type-label text-muted-foreground">{item.label}</span>
                        </li>
                    ))}
                </ul>
            </div>

            {simple && <DoNowPanel overview={overview} onRebook={setRebooking} />}

            <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-[1.15fr_1fr_0.9fr]">
                <Panel region="waiting" title="Precisam de você" meta={conversations ? `prazo da equipe: ${overview.slaMinutes} min` : undefined} href="/atendimento" linkLabel="Abrir conversas">
                    {!conversations ? <Empty>Não foi possível carregar as conversas agora.</Empty>
                        : conversations.waiting.length === 0 ? (
                            <Empty>Ninguém esperando resposta da equipe. {conversations.withAssistant > 0 && `O assistente cuida de ${conversations.withAssistant} ${conversations.withAssistant === 1 ? 'conversa' : 'conversas'}.`}</Empty>
                        ) : (
                            <ul>
                                {conversations.waiting.map((item) => (
                                    <li key={item.id} className="border-t border-border">
                                        <Link href={`/atendimento?conversa=${item.id}`} className="focus-ring grid grid-cols-[2rem_minmax(0,1fr)_auto] items-center gap-3 px-4 py-2.5 hover:bg-surface-subtle">
                                            <span className="flex size-8 items-center justify-center rounded-full bg-muted ds-type-label font-semibold text-muted-foreground" aria-hidden="true">{initials(item.contactName)}</span>
                                            <span className="min-w-0">
                                                <span className="flex items-center gap-2">
                                                    <span className="truncate ds-type-body font-semibold text-foreground">{item.contactName}</span>
                                                    <span className="shrink-0 rounded-full bg-muted px-2 ds-type-metadata text-muted-foreground">{INBOX_CHANNEL_LABELS[item.channel]}</span>
                                                </span>
                                                <span className="block truncate ds-type-label text-muted-foreground">{item.lastMessage || (item.assignedName ? `Com ${item.assignedName}` : 'Sem responsável')}</span>
                                            </span>
                                            <span className={cn('inline-flex items-center gap-1 rounded-full px-2 py-0.5 ds-type-label font-semibold tabular-nums',
                                                item.late ? 'bg-destructive-subtle text-destructive-readable' : 'bg-warning-subtle text-warning-readable')}>
                                                <Clock className="size-3.5" aria-hidden="true" />
                                                <span><span className="sr-only">{item.late ? 'Atrasada, esperando há ' : 'Esperando há '}</span>{formatWaiting(item.minutes)}</span>
                                            </span>
                                        </Link>
                                    </li>
                                ))}
                            </ul>
                        )}
                </Panel>

                <Panel region="agenda" title="Agenda de hoje" meta={appointments && overview.agendaConfigured ? `${appointments.length} ${appointments.length === 1 ? 'horário' : 'horários'}` : undefined} href={overview.agendaConfigured ? '/agenda' : undefined} linkLabel={overview.agendaConfigured ? 'Agenda completa' : undefined}>
                    {!overview.agendaConfigured ? (
                        <Empty>A agenda ainda não está ligada. Um administrador liga em <Link className="font-semibold text-primary hover:underline" href="/settings">Configurações, Agenda</Link>.</Empty>
                    ) : !appointments ? <Empty>Não foi possível carregar a agenda agora.</Empty>
                        : appointments.length === 0 ? <Empty>Nenhum horário marcado para hoje.</Empty> : (
                            <>
                                {(agendaPreview.hasUpcoming && agendaPreview.remainingCount > 0) || !agendaPreview.hasUpcoming ? (
                                    <p className="border-t border-border px-4 py-2.5 ds-type-label text-muted-foreground" role="status">
                                        {agendaPreview.hasUpcoming
                                            ? `Mostrando os ${agendaPreview.appointments.length} próximos de ${appointments.length} horários.`
                                            : `Não há próximos horários. Mostrando os ${agendaPreview.appointments.length} últimos do dia.`}
                                    </p>
                                ) : null}
                                <ol className="space-y-2 px-4 pb-4">
                                {agendaPreview.appointments.map((item, index) => {
                                    const past = Date.parse(item.end) <= now;
                                    return (
                                        <li key={item.id}>
                                            {index === 0 && agendaPreview.showNowMarker && (
                                                <p className="mb-2 flex items-center gap-2 ds-type-metadata font-bold text-destructive-readable" aria-hidden="true">
                                                    AGORA {time(new Date(now).toISOString())}<span className="h-px flex-1 bg-destructive/60" />
                                                </p>
                                            )}
                                            <div className="grid grid-cols-[3rem_minmax(0,1fr)] gap-3" data-past={past || undefined}>
                                                <span className="pt-2 ds-type-body font-semibold tabular-nums text-muted-foreground">{time(item.start)}</span>
                                                <div className={cn('rounded-r-[var(--radius-control)] border-l-[3px] bg-surface-subtle px-3 py-2', past ? 'border-border' : 'border-primary')}>
                                                    {past && <span className="sr-only">Já passou. </span>}
                                                    <p className="truncate ds-type-body font-semibold text-foreground">
                                                        {item.leadId ? <Link className="hover:underline" href={`/leads?lead=${item.leadId}`}>{item.leadName || 'Contato'}</Link> : (item.leadName || 'Contato')} · {item.serviceName}
                                                    </p>
                                                    <p className="truncate ds-type-label text-muted-foreground">{item.professionalName}{item.isSimulated ? ' · agenda simulada' : ''}</p>
                                                    <p className="mt-1">
                                                        {item.contactConfirmed ? (
                                                            <span className="inline-flex items-center gap-1 rounded-full bg-success-subtle px-2 ds-type-metadata font-semibold text-success-readable"><Check className="size-3" aria-hidden="true" />Confirmou</span>
                                                        ) : item.reminder === 'sent' ? (
                                                            <span className="rounded-full bg-muted px-2 ds-type-metadata text-muted-foreground">Lembrete enviado</span>
                                                        ) : item.reminder === 'failed' ? (
                                                            <span className="rounded-full bg-warning-subtle px-2 ds-type-metadata font-semibold text-warning-readable">Lembrete não enviado</span>
                                                        ) : null}
                                                    </p>
                                                </div>
                                            </div>
                                        </li>
                                    );
                                })}
                                </ol>
                            </>
                        )}
                </Panel>

                <Panel region="journey" title="Parados na jornada" meta={`${TODAY_LIMITS.stalledDays} dias ou mais na mesma etapa`} href="/leads" linkLabel="Ver jornada">
                    {!overview.stages ? <Empty>Não foi possível carregar a jornada agora.</Empty> : (
                        <ul>
                            {overview.stages.map((stage) => {
                                const share = stage.total ? stage.stalled / stage.total : 0;
                                return (
                                    <li key={stage.key} className="space-y-1.5 border-t border-border px-4 py-2.5">
                                        <div className="flex items-baseline justify-between gap-3">
                                            <span className="truncate ds-type-body font-semibold text-foreground">{stage.label}</span>
                                            <span className="shrink-0 ds-type-label text-muted-foreground">
                                                {stage.total === 0 ? 'ninguém' : stage.stalled === 0 ? `${stage.total} em dia` : `${stage.stalled} de ${stage.total} parados`}
                                            </span>
                                        </div>
                                        <div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                                            <div className={cn('h-full rounded-full', stage.stalled ? 'bg-warning' : 'bg-success')} style={{ width: `${stage.total ? Math.max(4, Math.round(share * 100)) : 0}%` }} />
                                        </div>
                                    </li>
                                );
                            })}
                        </ul>
                    )}
                    <div className="border-t border-border px-4 pb-4 pt-3">
                        <h3 className="mb-2 ds-type-label font-semibold text-foreground">De onde vieram ({TODAY_LIMITS.sourceDays} dias)</h3>
                        {overview.sources.length === 0 ? <p className="ds-type-label text-muted-foreground">Nenhum contato novo.</p> : (
                            <ul className="flex flex-wrap gap-2">
                                {overview.sources.map((item) => (
                                    <li key={item.source} className="rounded-full bg-muted px-2.5 py-0.5 ds-type-label text-muted-foreground">{item.source} <span className="font-semibold tabular-nums text-foreground">{item.count}</span></li>
                                ))}
                            </ul>
                        )}
                    </div>
                </Panel>
            </div>

            {overview.agendaConfigured && <SurveyTodayPanel />}

            {(overview.agendaConfigured || overview.returnMonths) && (
            <div className={cn('grid gap-4', overview.agendaConfigured && 'lg:grid-cols-2', overview.agendaConfigured && overview.returnMonths && 'xl:grid-cols-3')}>
            {overview.agendaConfigured && <TomorrowPanel overview={overview} time={time} />}
            {overview.agendaConfigured && (
                <Panel region="no-shows" title="Faltaram e ainda não remarcaram" meta={`últimos ${TODAY_LIMITS.noShowDays} dias`} href="/agenda" linkLabel="Abrir agenda">
                    {!overview.noShows ? <Empty>Não foi possível carregar as faltas agora.</Empty>
                        : overview.noShows.length === 0 ? <Empty>Ninguém com falta esperando um novo horário.</Empty> : (
                            <ul>
                                {overview.noShows.map((item) => (
                                    <li key={item.appointmentId} className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-2.5">
                                        <span className="flex min-w-[12rem] flex-1 items-start gap-3">
                                            <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-destructive-subtle text-destructive-readable" aria-hidden="true"><UserX className="size-4" /></span>
                                            <span className="min-w-0">
                                                <Link href={`/leads?lead=${item.leadId}`} className="focus-ring block truncate rounded-[var(--radius-control)] ds-type-body font-semibold text-foreground hover:underline">{item.leadName}</Link>
                                                <span className="block truncate ds-type-label text-muted-foreground">Faltou {missedAt(item.start)} · {item.serviceName} com {item.professionalName}</span>
                                                <NoShowReason appointmentId={item.appointmentId} initial={item.noShowReason} />
                                            </span>
                                        </span>
                                        <span className="flex shrink-0 gap-2">
                                            <Button asChild size="sm" variant="outline">
                                                <Link href={`/atendimento?lead=${item.leadId}&rascunho=faltou`}><MessagesSquare className="h-4 w-4" /> Mensagem pronta</Link>
                                            </Button>
                                            <Button type="button" size="sm" variant="outline" onClick={() => setRebooking(item)}>
                                                <CalendarClock className="h-4 w-4" /> Remarcar
                                            </Button>
                                        </span>
                                    </li>
                                ))}
                            </ul>
                        )}
                </Panel>
            )}
            {overview.returnMonths && (
                <Panel region="returning" title="Quem pode voltar" meta={`alta há ${overview.returnMonths} ${overview.returnMonths === 1 ? 'mês' : 'meses'} ou mais, ou reativação autorizada`} href="/leads" linkLabel="Ver jornada">
                    {!overview.returning ? <Empty>Não foi possível carregar agora.</Empty>
                        : overview.returning.length === 0 ? <Empty>Ninguém para convidar de volta por enquanto.</Empty> : (
                            <>
                                <p className="border-t border-border px-4 py-2 ds-type-label text-muted-foreground">Antes de escrever para quem teve alta, confira na ficha se a pessoa autorizou novo contato.</p>
                                <ul>
                                    {overview.returning.map((item) => (
                                        <li key={item.leadId} className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-2.5">
                                            <span className="flex min-w-[12rem] flex-1 items-start gap-3">
                                                <span className={cn('mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full', item.authorized ? 'bg-success-subtle text-success-readable' : 'bg-muted text-muted-foreground')} aria-hidden="true"><RotateCcw className="size-4" /></span>
                                                <span className="min-w-0">
                                                    <Link href={`/leads?lead=${item.leadId}`} className="focus-ring block truncate rounded-[var(--radius-control)] ds-type-body font-semibold text-foreground hover:underline">{item.leadName}</Link>
                                                    <span className="block truncate ds-type-label text-muted-foreground">{item.stageLabel} desde {monthYear(item.since)}</span>
                                                </span>
                                            </span>
                                            <span className="flex shrink-0 gap-2">
                                                {/* A ready message only for who authorized a new contact; the others are checked on the record first. */}
                                                <Button asChild size="sm" variant="outline">
                                                    <Link href={item.authorized ? `/atendimento?lead=${item.leadId}&rascunho=voltar` : `/leads?lead=${item.leadId}`}>
                                                        <MessagesSquare className="h-4 w-4" /> {item.authorized ? 'Mensagem pronta' : 'Retomar contato'}
                                                    </Link>
                                                </Button>
                                                {overview.agendaConfigured && (
                                                    <Button type="button" size="sm" variant="outline" onClick={() => setRebooking({ leadId: item.leadId, leadName: item.leadName })}>
                                                        <CalendarPlus className="h-4 w-4" /> Agendar
                                                    </Button>
                                                )}
                                            </span>
                                        </li>
                                    ))}
                                </ul>
                            </>
                        )}
                </Panel>
            )}
            </div>
            )}
            {overview.agendaConfigured && <PatientAlertsPanel alerts={overview.alerts} onBook={setRebooking} />}
            {overview.agendaConfigured && <OnlineSwitchPanel data={overview.onlineSwitch} />}
            {rebooking && (
                <SchedulingSheet
                    open
                    onOpenChange={(open) => { if (!open) { setRebooking(null); router.refresh(); } }}
                    target={{ leadId: rebooking.leadId }}
                    contactName={rebooking.leadName}
                    onChanged={() => router.refresh()}
                />
            )}

            <nav aria-label="Atalhos do dia" className="grid gap-3 sm:grid-cols-3">
                {[
                    { href: '/atendimento', icon: MessagesSquare, title: 'Conversas', text: 'Responder e passar para o assistente' },
                    { href: '/leads', icon: Route, title: 'Jornada', text: 'Mover pessoas entre as etapas' },
                    { href: overview.agendaConfigured ? '/settings?tab=scheduling' : '/assistente', icon: overview.agendaConfigured ? CalendarDays : Bot, title: overview.agendaConfigured ? 'Agenda e assistente' : 'Assistente', text: 'Horários, regras e respostas' },
                ].map((item) => (
                    <Link key={item.href + item.title} href={item.href} className="focus-ring flex items-center gap-3 rounded-[var(--radius-panel)] border border-border bg-card px-4 py-3 hover:border-primary/40">
                        <span className="flex size-9 items-center justify-center rounded-[var(--radius-control)] bg-primary/10 text-primary"><item.icon className="size-5" aria-hidden="true" /></span>
                        <span className="min-w-0"><span className="block ds-type-body font-semibold text-foreground">{item.title}</span><span className="block truncate ds-type-label text-muted-foreground">{item.text}</span></span>
                    </Link>
                ))}
            </nav>
        </div>
    );
}
