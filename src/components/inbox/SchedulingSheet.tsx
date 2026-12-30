'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { CalendarCheck, CalendarClock, CalendarX, FlaskConical, ListPlus, Loader2, Search } from 'lucide-react';
import { AppointmentPriceEditor } from '@/components/agenda/AppointmentPriceEditor';
import { AppointmentPlanPanel } from '@/components/agenda/AppointmentPlanPanel';
import { preferredAgendaSlot } from '@/config/agenda-booking';
import { Input } from '@/components/ui/input';
import { WAITLIST_PERIODS, WAITLIST_PERIOD_LABELS, waitlistPreferenceLabel, type WaitlistEntry, type WaitlistPeriod } from '@/config/waitlist';
import { CANCEL_REASON_GROUPS } from '@/config/agenda-insights';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { ThemeSelect } from '@/components/ui/theme/ThemeComponents';
import { MINOR_PENDING_LABEL } from '@/config/patient-minor';
import {
    bookSlot, cancelAppointment, getScheduling, joinWaitlist, leaveWaitlist, registerChangeNotice, rescheduleSlot, searchSlots,
    type ConversationScheduling, type SchedulingTarget,
} from '@/app/(dashboard)/atendimento/scheduling-actions';
import { announceRebuild } from '@/components/financeiro/announce-rebuild';
import { StatementSettlementLink } from '@/components/financeiro/StatementSettlementLink';
import { ChangeFields, changePreview, emptyChange, NoticeReasonField } from './ChangeFields';
import { usePermissions } from '@/hooks/usePermissions';
import { WEEKDAY_LABELS, needsRoom, roomPlan, sessionPlaceFields, sessionPlaceOf, SESSION_PLACES, SESSION_PLACE_LABELS, type SessionPlace, SLOT_KIND_HELP, SLOT_KIND_LABELS, formatSlotHour, formatSlotTime, groupSlotsByDay, servicePriceLines, weeklyLabel, weeklyOf, type AppointmentView, type HealthPlan, type SchedulingProfessional, type SchedulingServiceItem, type Slot } from '@/config/scheduling';

interface SchedulingSheetProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    /** A conversation (inbox) or a lead (lead sheet, with or without conversation). */
    target: SchedulingTarget;
    contactName: string;
    /** Opens already moving this appointment to another time. */
    rescheduleId?: string | null;
    /** Opens the existing cancellation confirmation for this appointment. */
    cancelId?: string | null;
    /** When opened from an agenda vacancy, keep its professional and time as the initial choice. */
    preferredSlot?: { professionalId: string; start: string };
    /** Called after a booking or cancellation so the conversation reloads. */
    onChanged: (result: { leadMoved: boolean }) => void;
}

/**
 * "Agendar" from a conversation: the lead's appointments, then service,
 * professional and the free slots of the agenda. Booking always asks the
 * agenda again, so a slot taken meanwhile is refused instead of doubled.
 */
/** After a time opens: how many people on the waiting list fit it. */
function announceWaitlist(count: number) {
    if (count > 0) toast.info(`${count === 1 ? '1 pessoa da lista de espera cabe' : `${count} pessoas da lista de espera cabem`} no horário que abriu. Veja na Agenda.`, { action: { label: 'Abrir agenda', onClick: () => { window.location.href = '/agenda#lista-de-espera'; } } });
}

export function SchedulingSheet({ open, onOpenChange, ...props }: SchedulingSheetProps) {
    return (
        <Sheet open={open} onOpenChange={onOpenChange}>
            <SheetContent side="right" className="w-full gap-0 overflow-hidden p-0 sm:max-w-md" data-qa-region="scheduling-sheet">
                {open && <SchedulingBody {...props} />}
            </SheetContent>
        </Sheet>
    );
}

function SchedulingBody({ target, contactName, rescheduleId = null, cancelId = null, preferredSlot, onChanged }: Omit<SchedulingSheetProps, 'open' | 'onOpenChange'>) {
    const { can } = usePermissions();
    const [data, setData] = useState<ConversationScheduling | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [serviceId, setServiceId] = useState('');
    const [professionalId, setProfessionalId] = useState('');
    const [slots, setSlots] = useState<Slot[] | null>(null);
    const [searching, setSearching] = useState(false);
    const searchSequence = useRef(0);
    const [selected, setSelected] = useState<Slot | null>(null);
    const [notify, setNotify] = useState(true);
    /** Book as a fixed weekly time ("toda terça às 16h"). */
    const [weekly, setWeekly] = useState(false);
    /** Where the session happens: each place has its own hours, so it is chosen before the times. */
    const [chosenWhere, setChosenWhere] = useState<SessionPlace>('clinic');
    const [roomId, setRoomId] = useState('');
    const [busy, setBusy] = useState(false);
    const [confirmCancel, setConfirmCancel] = useState<string | null>(cancelId);
    const [cancelForm, setCancelForm] = useState(emptyChange);
    const [moveForm, setMoveForm] = useState(emptyChange);
    const [cancelReason, setCancelReason] = useState('');
    /** Why a notice is registered or withdrawn: kept with the person who did it. */
    const [noticeReason, setNoticeReason] = useState('');
    const [withdrawing, setWithdrawing] = useState<{ id: string; kind: 'cancel' | 'reschedule'; at: string } | null>(null);
    /** Appointment being moved to another time; null books a new one. */
    const [rescheduling, setRescheduling] = useState<string | null>(rescheduleId);
    /** When the agenda was loaded; decides which appointments are still ahead. */
    const [loadedAt, setLoadedAt] = useState(0);

    const canNotify = Boolean(data?.canNotify);
    const targetKey = 'conversationId' in target ? `c:${target.conversationId}` : `l:${target.leadId}`;

    useEffect(() => {
        let alive = true;
        getScheduling(target).then((result) => {
            if (!alive) return;
            if (!result.success) { setError(result.error); return; }
            setData(result.data);
            setLoadedAt(Date.parse(result.data.loadedAt));
            const moving = rescheduleId ? result.data.appointments.find((item) => item.id === rescheduleId) : null;
            const sameService = moving ? result.data.services.find((service) => service.name === moving.serviceName)?.id : undefined;
            // Opens on what the triage chose: service, and the professional when only one fits.
            const triage = result.data.suggestion;
            const triageService = !moving ? triage?.serviceId ?? undefined : undefined;
            setServiceId((current) => sameService || triageService || (result.data.services.some((service) => service.id === current) ? current : result.data.services[0]?.id || ''));
            if (!moving && preferredSlot) setProfessionalId(preferredSlot.professionalId);
            else if (!moving && triage?.professionalIds.length === 1) setProfessionalId(triage.professionalIds[0]);
        });
        return () => { alive = false; };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- reload only when the target changes
    }, [targetKey]);

    const professionals = useMemo(() => (data?.professionals || []).filter((item) => item.serviceIds.includes(serviceId)), [data, serviceId]);
    // The team can change only what has not started: after the start, presence or absence decides.
    const upcoming = useMemo(() => (data?.appointments || []).filter((item) => item.status === 'confirmed' && Date.parse(item.start) > loadedAt)
        .sort((a, b) => a.start.localeCompare(b.start)), [data, loadedAt]);
    const past = useMemo(() => (data?.appointments || []).filter((item) => !upcoming.includes(item))
        .filter((item, index) => index < 5 || item.cancelCharged === true), [data, upcoming]);
    /** Triage chose several professionals: offer only their times when none was picked. */
    const triageProfessionals = useMemo(() => data?.suggestion?.professionalIds ?? [], [data]);
    const fitting = useMemo(() => (slots && !professionalId && triageProfessionals.length > 1
        ? slots.filter((slot) => triageProfessionals.includes(slot.professionalId))
        : slots), [slots, professionalId, triageProfessionals]);
    const [showAll, setShowAll] = useState(false);
    const NEXT_SLOTS = 6;
    const shown = useMemo(() => (fitting ? (showAll ? fitting : fitting.slice(0, NEXT_SLOTS)) : null), [fitting, showAll]);
    const groups = useMemo(() => (shown && data ? groupSlotsByDay(shown, data.timeZone) : []), [shown, data]);

    const search = async () => {
        if (!serviceId) return;
        const sequence = ++searchSequence.current;
        setSearching(true); setSelected(null); setShowAll(false);
        try {
            const result = await searchSlots(target, serviceId, professionalId || null, Boolean(preferredSlot), where);
            if (sequence !== searchSequence.current) return;
            if (result.success) {
                setSlots(result.data);
                const chosen = preferredSlot && professionalId === preferredSlot.professionalId
                    ? preferredAgendaSlot(result.data, preferredSlot)
                    : undefined;
                if (chosen) { setSelected(chosen); setShowAll(true); }
            } else { setSlots(null); toast.error(result.error); }
        } catch {
            if (sequence === searchSequence.current) { setSlots(null); toast.error('Não foi possível buscar horários. Tente novamente.'); }
        } finally {
            if (sequence === searchSequence.current) setSearching(false);
        }
    };

    const reload = async () => {
        const result = await getScheduling(target);
        if (result.success) { setData(result.data); setLoadedAt(Date.parse(result.data.loadedAt)); }
    };

    const movingItem = useMemo(() => (rescheduling ? upcoming.find((item) => item.id === rescheduling) ?? null : null), [rescheduling, upcoming]);

    const where: SessionPlace = movingItem ? sessionPlaceOf(movingItem.modality, movingItem.place) : chosenWhere;
    const { modality, place } = sessionPlaceFields(where);
    const movePreview = data && movingItem ? changePreview(data, movingItem, moveForm, true) : null;

    // The next free times show by themselves: no "search" click needed.
    useEffect(() => {
        if (!data || data.blocked || !serviceId) return;
        const timer = window.setTimeout(() => void search(), 0);
        return () => window.clearTimeout(timer);
        // eslint-disable-next-line react-hooks/exhaustive-deps -- search when the choice changes
    }, [Boolean(data), data?.blocked, serviceId, professionalId, where]);
    const cancelling = upcoming.find((item) => item.id === confirmCancel);
    const cancelPreview = data && cancelling && cancelReason ? changePreview(data, cancelling, cancelForm, false, cancelReason) : null;

    const startRescheduling = (item: AppointmentView) => {
        setMoveForm(emptyChange);
        setNoticeReason('');
        setRescheduling(item.id);
        const sameService = data?.services.find((service) => service.name === item.serviceName)?.id;
        if (sameService) setServiceId(sameService);
        setSlots(null); setSelected(null);
    };

    const book = async () => {
        if (!selected || busy) return;
        setBusy(true);
        const notifyContact = notify && canNotify;
        const weeklyChosen = weekly && !movingItem && Boolean(data?.weeklyAllowed);
        const result = movingItem
            ? await rescheduleSlot(target, movingItem.id, { confirmation: movePreview?.confirmation, reason: movePreview?.moveReason, serviceId, slotRef: selected.ref, notifyContact })
            : await bookSlot(target, { serviceId, slotRef: selected.ref, notifyContact, weekly: weeklyChosen, modality, place: modality === 'online' ? null : place, roomId: needsRoom(modality, place) ? roomId || null : null });
        setBusy(false);
        if (!result.success) {
            toast.error(result.error);
            if (movingItem) { setMoveForm(emptyChange); await reload(); }
            await search();
            return;
        }
        const leadMoved = 'leadMoved' in result.data ? Boolean(result.data.leadMoved) : false;
        const fixed = 'weekly' in result.data ? result.data.weekly : null;
        toast.success(movingItem ? 'Remarcado. O horário anterior foi cancelado.' : fixed ? `Horário fixo marcado: ${fixed}.` : leadMoved ? 'Agendado. A pessoa foi para Avaliação agendada.' : 'Agendado.');
        if ('skippedWeeks' in result.data && result.data.skippedWeeks.length) {
            toast.info(`Semanas já ocupadas, não marcadas: ${result.data.skippedWeeks.map((date) => date.split('-').reverse().slice(0, 2).join('/')).join(', ')}.`);
        }
        if (result.data.notifyError) toast.error(`O aviso ao contato não foi enviado: ${result.data.notifyError}`);
        if ('paymentNote' in result.data && result.data.paymentNote) toast.info('Primeira consulta aguardando pagamento antecipado. Envie as instruções de pagamento ao contato.');
        if ('waitlistFits' in result.data) announceWaitlist(result.data.waitlistFits);
        if ('charges' in result.data && result.data.charges) announceRebuild(result.data.charges);
        setSelected(null); setSlots(null); setRescheduling(null); setWeekly(false);
        await reload();
        onChanged({ leadMoved });
    };

    const recordNotice = async (id: string, kind: 'cancel' | 'reschedule', withdrawAt: string | null = null) => {
        setBusy(true);
        const result = await registerChangeNotice(target, id, kind, noticeReason, withdrawAt);
        if (result.success) {
            setNoticeReason(''); setWithdrawing(null);
            await reload();
            toast.success(withdrawAt ? 'Aviso anulado. O prazo passa a contar a partir de agora.' : 'Aviso registrado. O horário continua marcado até a confirmação da equipe.');
        } else { toast.error(result.error); await reload(); }
        setBusy(false);
    };

    const cancel = async (appointment: AppointmentView) => {
        setBusy(true);
        const result = await cancelAppointment(target, appointment.id, cancelReason || null, cancelPreview?.confirmation);
        setBusy(false);
        setConfirmCancel(null);
        setCancelReason('');
        setCancelForm(emptyChange);
        if (!result.success) { toast.error(result.error); await reload(); return; }
        toast.success(result.data.charged ? 'Agendamento cancelado. Pela regra da clínica, esta consulta é cobrada.' : 'Agendamento cancelado.');
        if (result.data.charges) announceRebuild(result.data.charges);
        announceWaitlist(result.data.waitlistFits);
        await reload();
        onChanged({ leadMoved: false });
    };

    return (
        <>
                <SheetHeader className="border-b border-border p-4">
                    <SheetTitle>{cancelId ? 'Cancelar agendamento' : movingItem ? 'Remarcar' : 'Agendar'}</SheetTitle>
                    <SheetDescription>{contactName}{data ? ` · ${data.providerLabel}` : ''}</SheetDescription>
                </SheetHeader>
                <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4">
                    {!data && !error && <p className="ds-type-label text-muted-foreground">Carregando a agenda...</p>}
                    {error && <p role="alert" className="ds-type-body text-destructive">{error}</p>}
                    {data && cancelId && confirmCancel === cancelId && !upcoming.some((item) => item.id === cancelId) && <p role="alert" className="ds-type-label text-destructive">Este horário não está mais disponível para cancelamento.</p>}
                    {data && rescheduleId && rescheduling === rescheduleId && !upcoming.some((item) => item.id === rescheduleId) && <p role="alert" className="ds-type-label text-destructive">Este horário não está mais disponível para remarcação.</p>}

                    {data?.simulated && (
                        <p className="flex items-start gap-2 rounded-[var(--radius-control)] border border-border bg-muted/40 p-3 ds-type-label text-muted-foreground">
                            <FlaskConical aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
                            Agenda simulada: os horários vêm das regras em Configurações, Agenda, e nada vai para a agenda oficial.
                        </p>
                    )}

                    {data && (upcoming.length > 0 || past.length > 0) && (
                        <section aria-labelledby="scheduling-booked" className="space-y-2">
                            <h3 id="scheduling-booked" className="ds-type-label font-semibold text-foreground">Agendamentos deste contato</h3>
                            <ul className="space-y-2">
                                {[...upcoming, ...past].map((item) => (
                                    <li key={item.id} className="rounded-[var(--radius-control)] border border-border p-3">
                                        <p className="ds-type-body font-medium text-foreground">{formatSlotTime(item.start, data.timeZone)}</p>
                                        <p className="ds-type-label text-muted-foreground">
                                            {item.serviceName} · {item.professionalName}
                                            {item.status === 'cancelled' ? ` · Cancelado${item.cancelReason ? ` (${item.cancelReason})` : ''}` : Date.parse(item.end) <= loadedAt ? ' · Passou' : ''}
                                            {item.bookedBy === 'agent' ? ' · pelo assistente' : ''}
                                            {item.attendance === 'attended' ? ' · Veio' : item.attendance === 'no_show' && item.status === 'confirmed' ? ` · Faltou${item.noShowChargeable && !item.isSimulated ? ' (cobrável)' : ''}${item.noShowReason ? ` (${item.noShowReason})` : ''}` : ''}
                                            {item.contactConfirmed ? ' · Contato confirmou' : item.reminder === 'sent' ? ' · Lembrete enviado' : item.reminder === 'failed' ? ' · Lembrete não enviado' : ''}
                                            {item.status === 'cancelled' && item.cancelCharged ? ' · Cobrado' : ''}
                                        </p>
                                        {item.status === 'cancelled' && item.cancelCharged && !item.isSimulated && <AppointmentPriceEditor appointmentId={item.id} />}
                                        {item.status === 'confirmed' && !item.isSimulated && <AppointmentPlanPanel appointmentId={item.id} />}
                                        {item.status === 'confirmed' && (item.cancelRequestedAt || item.rescheduleRequestedAt) && (
                                            <p className="ds-type-label font-medium text-warning-readable">
                                                {item.cancelRequestedAt && 'Aviso de cancelamento registrado. '}
                                                {item.rescheduleRequestedAt && 'Aviso de remarcação registrado.'}
                                            </p>
                                        )}
                                        {upcoming.includes(item) && (item.cancelRequestedAt || item.rescheduleRequestedAt) && (withdrawing?.id === item.id ? (
                                            <div className="mt-1 grid gap-2">
                                                <NoticeReasonField id={`withdraw-reason-${item.id}`} label="Por que o aviso será anulado?" value={noticeReason} onChange={setNoticeReason} />
                                                <div className="flex flex-wrap gap-2">
                                                    <Button type="button" size="sm" variant="outline" disabled={busy || !noticeReason.trim()}
                                                        onClick={() => recordNotice(withdrawing.id, withdrawing.kind, withdrawing.at)}>Anular aviso</Button>
                                                    <Button type="button" size="sm" variant="ghost" onClick={() => { setWithdrawing(null); setNoticeReason(''); }}>Manter aviso</Button>
                                                </div>
                                            </div>
                                        ) : (
                                            <div className="-ml-2 flex flex-wrap gap-1">
                                                {item.cancelRequestedAt && <Button type="button" size="sm" variant="ghost" disabled={busy}
                                                    onClick={() => { setNoticeReason(''); setWithdrawing({ id: item.id, kind: 'cancel', at: item.cancelRequestedAt! }); }}>Anular aviso de cancelamento</Button>}
                                                {item.rescheduleRequestedAt && <Button type="button" size="sm" variant="ghost" disabled={busy}
                                                    onClick={() => { setNoticeReason(''); setWithdrawing({ id: item.id, kind: 'reschedule', at: item.rescheduleRequestedAt! }); }}>Anular aviso de remarcação</Button>}
                                            </div>
                                        ))}
                                        {item.status === 'confirmed' && item.payment && (
                                            <p className={`mt-1 ds-type-label font-medium ${item.payment === 'paid' ? 'text-success-readable' : 'text-warning-readable'}`}>
                                                {item.payment === 'paid' ? 'Pago' : `Aguardando pagamento${item.paymentDueAt ? ` até ${formatSlotTime(item.paymentDueAt, data.timeZone)}` : ''}${item.proofReceived ? ' · comprovante recebido, aguardando extrato' : ''}`}
                                            </p>
                                        )}
                                        {upcoming.includes(item) && (confirmCancel === item.id ? (
                                            <div className="mt-2 flex flex-wrap items-center gap-2">
                                                <span className="ds-type-label text-foreground">Cancelar este horário?</span>
                                                <label htmlFor={`cancel-reason-${item.id}`} className="sr-only">Motivo do cancelamento</label>
                                                <ThemeSelect id={`cancel-reason-${item.id}`} value={cancelReason} onChange={(event) => { setCancelReason(event.target.value); setCancelForm(emptyChange); }} className="h-10 w-full min-w-0" aria-describedby={`cancel-reason-hint-${item.id}`}>
                                                    <option value="">Por que vai cancelar?</option>
                                                    {CANCEL_REASON_GROUPS.map((group) => (
                                                        <optgroup key={group.key} label={group.label}>
                                                            {group.reasons.map((reason) => <option key={reason} value={reason}>{reason}</option>)}
                                                        </optgroup>
                                                    ))}
                                                </ThemeSelect>
                                                <span id={`cancel-reason-hint-${item.id}`} className="sr-only">Escolha um motivo para cancelar. Se a pessoa não disse, escolha “Paciente não disse”.</span>
                                                {!item.cancelRequestedAt && <>
                                                    <NoticeReasonField id={`notice-reason-${item.id}`} label="Como o aviso chegou (para registrar o aviso agora)" value={noticeReason} onChange={setNoticeReason} />
                                                    <Button type="button" size="sm" variant="outline" disabled={busy || !noticeReason.trim()}
                                                        onClick={() => recordNotice(item.id, 'cancel')}>Registrar aviso agora e cancelar depois</Button>
                                                </>}
                                                {cancelPreview && <ChangeFields preview={cancelPreview} data={data} form={cancelForm} update={setCancelForm} canResolve={can('billing:confirm')} />}
                                                <Button type="button" size="sm" variant="destructive" disabled={busy || !cancelPreview?.valid} title={cancelReason ? undefined : 'Escolha o motivo primeiro'} onClick={() => cancel(item)}>{cancelPreview?.charge ? 'Cancelar com cobrança' : 'Cancelar horário'}</Button>
                                                <Button type="button" size="sm" variant="ghost" onClick={() => { setConfirmCancel(null); setCancelReason(''); }}>Manter</Button>
                                            </div>
                                        ) : (
                                            <div className="mt-1 -ml-2 flex flex-wrap gap-1">
                                                {!data.blocked && (
                                                    <Button type="button" size="sm" variant={rescheduling === item.id ? 'secondary' : 'ghost'} onClick={() => startRescheduling(item)} aria-pressed={rescheduling === item.id}>
                                                        <CalendarClock className="h-4 w-4" /> Remarcar
                                                    </Button>
                                                )}
                                                {item.payment === 'pending' && <StatementSettlementLink />}
                                                <Button type="button" size="sm" variant="ghost" onClick={() => { setCancelReason(''); setCancelForm(emptyChange); setNoticeReason(''); setConfirmCancel(item.id); }}>
                                                    <CalendarX className="h-4 w-4" /> Cancelar
                                                </Button>
                                            </div>
                                        ))}
                                    </li>
                                ))}
                            </ul>
                        </section>
                    )}

                    {data?.blocked && (
                        <div className="space-y-2 rounded-[var(--radius-control)] border border-border p-3">
                            <p className="ds-type-body text-foreground">{data.blocked}</p>
                            <Link href="/settings?tab=scheduling" className="focus-ring rounded-[var(--radius-control)] ds-type-label font-medium text-primary underline-offset-4 hover:underline">
                                Abrir Configurações, Agenda
                            </Link>
                        </div>
                    )}

                    {data?.minorPending && <p role="status" className="rounded-[var(--radius-control)] border border-warning bg-warning-subtle px-3 py-2 ds-type-label text-foreground">
                        {MINOR_PENDING_LABEL}. Registre a autorização na ficha antes do início do atendimento.
                    </p>}

                    {data && !data.blocked && (
                        <section aria-labelledby="scheduling-new" className="space-y-3">
                            <h3 id="scheduling-new" className="ds-type-label font-semibold text-foreground">{movingItem ? 'Remarcar para' : 'Novo horário'}</h3>
                            {movingItem && (
                                <p className="flex flex-wrap items-center gap-x-2 rounded-[var(--radius-control)] border border-border bg-muted/40 p-2 ds-type-label text-foreground">
                                    <span>Horário atual: {formatSlotTime(movingItem.start, data.timeZone)}. Ele é cancelado quando o novo for confirmado.</span>
                                    <button type="button" className="focus-ring rounded-[var(--radius-control)] font-medium text-primary underline-offset-4 hover:underline" onClick={() => { setRescheduling(null); setSelected(null); }}>
                                        Marcar um novo em vez disso
                                    </button>
                                </p>
                            )}
                            {movingItem && !movingItem.rescheduleRequestedAt && <div className="grid gap-2">
                                <NoticeReasonField id={`notice-reason-${movingItem.id}`} label="Como o aviso chegou (para registrar o aviso agora)" value={noticeReason} onChange={setNoticeReason} />
                                <Button type="button" size="sm" variant="outline" disabled={busy || !noticeReason.trim()}
                                    onClick={() => recordNotice(movingItem.id, 'reschedule')}>Registrar aviso agora e remarcar depois</Button>
                            </div>}
                            {movePreview && <ChangeFields preview={movePreview} data={data} form={moveForm} update={setMoveForm} canResolve={can('billing:confirm')} />}
                            <div className="grid gap-3">
                                <label className="space-y-1">
                                    <span className="ds-type-label text-muted-foreground">Serviço</span>
                                    <ThemeSelect value={serviceId} onChange={(event) => {
                                        const nextService = event.target.value;
                                        searchSequence.current++;
                                        setServiceId(nextService);
                                        setProfessionalId(preferredSlot && data.professionals.some((professional) => professional.id === preferredSlot.professionalId && professional.serviceIds.includes(nextService)) ? preferredSlot.professionalId : '');
                                        setSlots(null); setSelected(null);
                                    }} className="h-10 w-full">
                                        {data.services.map((service) => <option key={service.id} value={service.id}>{`${service.name} (${service.durationMinutes} min)`}</option>)}
                                    </ThemeSelect>
                                </label>
                                <ServicePrices service={data.services.find((service) => service.id === serviceId) ?? null} plans={data.healthPlans} contactPlanId={data.contactPlanId} />
                                <label className="space-y-1">
                                    <span className="ds-type-label text-muted-foreground">Profissional</span>
                                    <ThemeSelect value={professionalId} onChange={(event) => { searchSequence.current++; setProfessionalId(event.target.value); setSlots(null); setSelected(null); }} className="h-10 w-full">
                                        <option value="">Qualquer profissional</option>
                                        {professionals.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                                    </ThemeSelect>
                                </label>
                            </div>
                            {!movingItem && (
                                <div role="group" aria-label="Onde será o atendimento" className="flex flex-wrap gap-2">
                                    {SESSION_PLACES.map((value) => (
                                        <Button key={value} type="button" size="sm" variant={chosenWhere === value ? 'default' : 'outline'} aria-pressed={chosenWhere === value}
                                            onClick={() => { searchSequence.current++; setChosenWhere(value); setSlots(null); setSelected(null); setRoomId(''); }}>
                                            {SESSION_PLACE_LABELS[value]}
                                        </Button>
                                    ))}
                                </div>
                            )}
                            <Button type="button" variant="outline" onClick={search} disabled={!serviceId || searching}>
                                {searching ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />} {searching ? 'Buscando horários...' : 'Atualizar horários'}
                            </Button>

                            {data.suggestion && !movingItem && (
                                <p data-qa-region="scheduling-triage" className="rounded-[var(--radius-control)] bg-info-subtle px-3 py-2 ds-type-label text-foreground">
                                    Serviço e profissional já vêm da triagem. Se precisar, troque acima.
                                </p>
                            )}
                            {preferredSlot && slots && professionalId === preferredSlot.professionalId && !preferredAgendaSlot(slots, preferredSlot) && (
                                <p role="status" className="ds-type-label text-warning-readable">O horário escolhido não foi encontrado para este serviço. Escolha outro horário ou serviço.</p>
                            )}
                            {fitting && fitting.length === 0 && <p className="ds-type-label text-muted-foreground">Nenhum horário livre no período da agenda.</p>}
                            {fitting && fitting.length > 0 && <p className="ds-type-body font-semibold text-foreground">{showAll ? 'Todos os horários livres' : 'Próximos horários livres'}</p>}
                            {groups.length > 0 && (
                                <div role="radiogroup" aria-label="Horários livres" className="space-y-3">
                                    {groups.map((group) => (
                                        <div key={group.day} className="space-y-1.5">
                                            <p className="ds-type-label font-medium text-foreground">{group.day}</p>
                                            <div className="grid grid-cols-2 gap-2">
                                                {group.slots.map((slot) => {
                                                    const active = selected?.ref === slot.ref;
                                                    return (
                                                        <button
                                                            key={slot.ref}
                                                            type="button"
                                                            role="radio"
                                                            aria-checked={active}
                                                            onClick={() => { setSelected(slot); setRoomId(''); }}
                                                            className={`focus-ring min-h-12 rounded-[var(--radius-control)] border px-3 py-2 text-left ds-type-body transition-colors ${active ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-background text-foreground hover:bg-muted'}`}
                                                        >
                                                            <span className="font-semibold">{formatSlotHour(slot.start, data.timeZone)}</span>
                                                            {!professionalId && <span className={active ? '' : 'text-muted-foreground'}> · {slot.professionalName}</span>}
                                                            <span title={SLOT_KIND_HELP[slot.kind]} className={`mt-0.5 flex items-center gap-1 text-metadata-ui ${active ? '' : slot.kind === 'single_date' ? 'text-warning-readable' : 'text-muted-foreground'}`}>
                                                                <span aria-hidden="true" className={`size-2 shrink-0 rounded-full ${slot.kind === 'single_date' ? 'bg-warning' : 'bg-success'}`} />
                                                                {SLOT_KIND_LABELS[slot.kind]}
                                                            </span>
                                                            {slot.roomFull && <span className={`block text-metadata-ui ${active ? '' : 'text-warning-readable'}`}>Sem sala: só online ou no consultório</span>}
                                                        </button>
                                                    );
                                                })}
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            )}
                            {fitting && fitting.length > NEXT_SLOTS && (
                                <Button type="button" variant="ghost" onClick={() => setShowAll((value) => !value)}>
                                    {showAll ? 'Mostrar só os próximos' : `Ver mais horários (${fitting.length - NEXT_SLOTS})`}
                                </Button>
                            )}
                        </section>
                    )}

                    {data && !data.blocked && !movingItem && (
                        <WaitlistBlock target={target} entry={data.waitlist} serviceId={serviceId} professionalId={professionalId}
                            services={data.services} professionals={data.professionals} onChanged={() => void reload()} />
                    )}
                </div>

                {data && !data.blocked && selected && (
                    <footer className="space-y-3 border-t border-border p-4">
                        <p className="ds-type-body text-foreground">
                            <strong className="font-semibold">{formatSlotTime(selected.start, data.timeZone)}</strong> · {selected.serviceName} com {selected.professionalName}
                        </p>
                        <p className="text-metadata-ui text-muted-foreground">{SLOT_KIND_HELP[selected.kind]}</p>
                        {!movingItem && data.weeklyAllowed && (
                            <label className={`flex items-start gap-2 ds-type-label ${selected.kind === 'every_week' ? 'text-foreground' : 'text-muted-foreground'}`}>
                                <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[var(--color-primary)]" checked={weekly && selected.kind === 'every_week'}
                                    disabled={selected.kind !== 'every_week'} onChange={(event) => setWeekly(event.target.checked)} />
                                <span>
                                    Horário fixo: {weeklyLabel(weeklyOf(selected.start, data.timeZone)).toLowerCase()}
                                    {selected.kind !== 'every_week' && <span className="block">Este horário é de um paciente fixo que desmarcou só esta data.</span>}
                                </span>
                            </label>
                        )}
                        {selected && !movingItem && needsRoom(modality, place) && (() => {
                            const professional = data.professionals.find((item) => item.id === selected.professionalId);
                            const options = professional ? roomPlan({ rooms: data.rooms, units: [...new Set(data.rooms.map((room) => room.unit))].map((name) => ({ name })) }, professional, selected.serviceId).rooms : [];
                            return options.length > 0 ? (
                                <div className="space-y-1">
                                    <label htmlFor="booking-room" className="ds-type-label">Sala</label>
                                    <ThemeSelect id="booking-room" value={roomId} onChange={(event) => setRoomId(event.target.value)}>
                                        <option value="">Automática (primeira livre)</option>
                                        {options.map((room) => <option key={room.id} value={room.id}>{room.unit} · {room.name}</option>)}
                                    </ThemeSelect>
                                </div>
                            ) : null;
                        })()}
                        {selected?.roomFull && needsRoom(modality, place) && <p role="note" className="text-metadata-ui text-warning-readable">Sem sala livre neste horário. Escolha online ou consultório do profissional, ou outro horário.</p>}
                        <label className={`flex items-start gap-2 ds-type-label ${canNotify ? 'text-foreground' : 'text-muted-foreground'}`}>
                            <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[var(--color-primary)]" checked={notify && canNotify} disabled={!canNotify} onChange={(event) => setNotify(event.target.checked)} />
                            <span>
                                Avisar o contato pelo WhatsApp
                                {!canNotify && <span className="block">Só dá para avisar até 24 horas depois da última mensagem do contato no WhatsApp.</span>}
                            </span>
                        </label>
                        <Button type="button" className="w-full" onClick={book} disabled={busy || movePreview?.valid === false}>
                            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CalendarCheck className="h-4 w-4" />} {movingItem ? 'Confirmar remarcação' : 'Confirmar agendamento'}
                        </Button>
                    </footer>
                )}
        </>
    );
}

/** Value of the chosen service: particular and each plan; the contact's plan first when the conversation told it. */
function ServicePrices({ service, plans, contactPlanId }: { service: SchedulingServiceItem | null; plans: HealthPlan[]; contactPlanId: string | null }) {
    if (!service) return null;
    const lines = servicePriceLines(service, plans);
    if (!lines.length) return null;
    const contactPlan = contactPlanId ? plans.find((plan) => plan.id === contactPlanId) ?? null : null;
    const covered = contactPlan ? lines.some((line) => line.planId === contactPlan.id) : true;
    const ordered = contactPlan ? [...lines.filter((line) => line.planId === contactPlan.id), ...lines.filter((line) => line.planId !== contactPlan.id)] : lines;
    return (
        <div data-qa-region="scheduling-prices" className="space-y-1 rounded-[var(--radius-control)] border border-border bg-surface-subtle px-3 py-2">
            <p className="ds-type-label font-medium text-muted-foreground">Valor</p>
            {contactPlan && !covered && (
                <p className="ds-type-label font-medium text-warning-readable">{`${contactPlan.name}, o plano do contato, não cobre este serviço.`}</p>
            )}
            <ul className="space-y-0.5">
                {ordered.map((line) => {
                    const mine = Boolean(contactPlan && line.planId === contactPlan.id);
                    return (
                        <li key={line.planId ?? 'particular'} className={`flex flex-wrap justify-between gap-x-3 ds-type-label ${mine ? 'font-semibold text-foreground' : 'text-foreground'}`}>
                            <span>{line.label}{mine ? ' (plano do contato)' : ''}</span>
                            <span className="tabular-nums">{line.value}</span>
                        </li>
                    );
                })}
            </ul>
        </div>
    );
}

/** The contact on the waiting list: join with the chosen service and professional, or leave. */
function WaitlistBlock({ target, entry, serviceId, professionalId, services, professionals, onChanged }: {
    target: SchedulingTarget; entry: WaitlistEntry | null; serviceId: string; professionalId: string;
    services: SchedulingServiceItem[]; professionals: SchedulingProfessional[]; onChanged: () => void;
}) {
    const [open, setOpen] = useState(false);
    const [preference, setPreference] = useState('');
    const [weekdays, setWeekdays] = useState<number[]>([]);
    const [periods, setPeriods] = useState<WaitlistPeriod[]>([]);
    const [notifyWhatsapp, setNotifyWhatsapp] = useState(false);
    const [busy, setBusy] = useState(false);
    const toggle = <T,>(list: T[], value: T): T[] => list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
    const serviceName = services.find((item) => item.id === serviceId)?.name ?? null;
    const professionalName = professionals.find((item) => item.id === professionalId)?.name ?? null;

    const join = async () => {
        setBusy(true);
        const result = await joinWaitlist(target, { serviceId: serviceId || null, professionalId: professionalId || null, preference, weekdays, periods, notifyWhatsapp });
        setBusy(false);
        if (!result.success) { toast.error(result.error); return; }
        toast.success('Na lista de espera. Quando abrir um horário que sirva, a Agenda mostra.');
        setOpen(false); setPreference(''); setWeekdays([]); setPeriods([]); setNotifyWhatsapp(false);
        onChanged();
    };
    const leave = async () => {
        setBusy(true);
        const result = await leaveWaitlist(target);
        setBusy(false);
        if (!result.success) { toast.error(result.error); return; }
        toast.success('Saiu da lista de espera.');
        onChanged();
    };

    return (
        <section aria-labelledby="scheduling-waitlist" className="space-y-2 rounded-[var(--radius-control)] border border-dashed border-border p-3">
            <h3 id="scheduling-waitlist" className="flex items-center gap-1.5 ds-type-label font-semibold text-foreground"><ListPlus aria-hidden="true" className="h-4 w-4" /> Lista de espera</h3>
            {entry ? (
                <>
                    <p className="ds-type-label text-foreground">
                        Na lista desde {new Date(entry.createdAt).toLocaleDateString('pt-BR')}: {entry.serviceName || 'qualquer serviço'}, {entry.professionalName || 'qualquer profissional'}
                        {waitlistPreferenceLabel(entry) ? ` · ${waitlistPreferenceLabel(entry)}` : ''}.
                    </p>
                    <p className="ds-type-label text-muted-foreground">{entry.notifyConsent ? 'Aceitou receber aviso de vaga pelo WhatsApp.' : 'Sem autorização para avisar por WhatsApp: não recebe oferta de vaga.'}</p>
                    <p className="ds-type-label text-muted-foreground">Sai da lista sozinha quando agendar.</p>
                    <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => void leave()}>Tirar da lista</Button>
                </>
            ) : open ? (
                <>
                    <p className="ds-type-label text-muted-foreground">Para {serviceName || 'qualquer serviço'}, com {professionalName || 'qualquer profissional'} (escolhidos acima).</p>
                    <label htmlFor="waitlist-preference" className="sr-only">Preferência de horário</label>
                    <Input id="waitlist-preference" value={preference} maxLength={300} placeholder="Observação, ex.: só depois das 17h" onChange={(event) => setPreference(event.target.value)} />
                    <fieldset className="space-y-1.5">
                        <legend className="ds-type-label font-medium text-foreground">Dias que servem (nenhum marcado: qualquer dia)</legend>
                        <div className="flex flex-wrap gap-1.5">
                            {WEEKDAY_LABELS.map((label, day) => (
                                <Button key={label} type="button" size="sm" variant={weekdays.includes(day) ? 'default' : 'outline'} aria-pressed={weekdays.includes(day)}
                                    onClick={() => setWeekdays((current) => toggle(current, day))}>{label.slice(0, 3)}</Button>
                            ))}
                        </div>
                    </fieldset>
                    <fieldset className="space-y-1.5">
                        <legend className="ds-type-label font-medium text-foreground">Períodos que servem (nenhum marcado: qualquer um)</legend>
                        <div className="flex flex-wrap gap-1.5">
                            {WAITLIST_PERIODS.map((period) => (
                                <Button key={period} type="button" size="sm" variant={periods.includes(period) ? 'default' : 'outline'} aria-pressed={periods.includes(period)}
                                    onClick={() => setPeriods((current) => toggle(current, period))}>{WAITLIST_PERIOD_LABELS[period]}</Button>
                            ))}
                        </div>
                    </fieldset>
                    <label className="flex items-start gap-2 ds-type-label text-foreground">
                        <input type="checkbox" className="mt-0.5 h-4 w-4 shrink-0 accent-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" checked={notifyWhatsapp}
                            onChange={(event) => setNotifyWhatsapp(event.target.checked)} />
                        <span>O paciente autorizou receber aviso de vaga pelo WhatsApp</span>
                    </label>
                    <div className="flex gap-2">
                        <Button type="button" size="sm" disabled={busy} onClick={() => void join()}>{busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <ListPlus className="h-4 w-4" />} Colocar na lista</Button>
                        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setOpen(false)}>Cancelar</Button>
                    </div>
                </>
            ) : (
                <>
                    <p className="ds-type-label text-muted-foreground">Nenhum horário serve? Coloque na lista de espera; quando um horário abrir, a Agenda mostra quem cabe.</p>
                    <Button type="button" size="sm" variant="outline" onClick={() => setOpen(true)}><ListPlus className="h-4 w-4" /> Colocar na lista de espera</Button>
                </>
            )}
        </section>
    );
}
