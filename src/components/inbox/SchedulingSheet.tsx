'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { CalendarCheck, CalendarClock, CalendarX, FlaskConical, Loader2, Search } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { ThemeSelect } from '@/components/ui/theme/ThemeComponents';
import {
    bookSlot, cancelAppointment, getScheduling, rescheduleSlot, searchSlots,
    type ConversationScheduling, type SchedulingTarget,
} from '@/app/(dashboard)/atendimento/scheduling-actions';
import { formatSlotHour, formatSlotTime, groupSlotsByDay, type AppointmentView, type Slot } from '@/config/scheduling';

interface SchedulingSheetProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    /** A conversation (inbox) or a lead (lead sheet, with or without conversation). */
    target: SchedulingTarget;
    contactName: string;
    /** Opens already moving this appointment to another time. */
    rescheduleId?: string | null;
    /** Called after a booking or cancellation so the conversation reloads. */
    onChanged: (result: { leadMoved: boolean }) => void;
}

/**
 * "Agendar" from a conversation: the lead's appointments, then service,
 * professional and the free slots of the agenda. Booking always asks the
 * agenda again, so a slot taken meanwhile is refused instead of doubled.
 */
export function SchedulingSheet({ open, onOpenChange, ...props }: SchedulingSheetProps) {
    return (
        <Sheet open={open} onOpenChange={onOpenChange}>
            <SheetContent side="right" className="w-full gap-0 overflow-hidden p-0 sm:max-w-md" data-qa-region="scheduling-sheet">
                {open && <SchedulingBody {...props} />}
            </SheetContent>
        </Sheet>
    );
}

function SchedulingBody({ target, contactName, rescheduleId = null, onChanged }: Omit<SchedulingSheetProps, 'open' | 'onOpenChange'>) {
    const [data, setData] = useState<ConversationScheduling | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [serviceId, setServiceId] = useState('');
    const [professionalId, setProfessionalId] = useState('');
    const [slots, setSlots] = useState<Slot[] | null>(null);
    const [searching, setSearching] = useState(false);
    const [selected, setSelected] = useState<Slot | null>(null);
    const [notify, setNotify] = useState(true);
    const [busy, setBusy] = useState(false);
    const [confirmCancel, setConfirmCancel] = useState<string | null>(null);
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
            setServiceId((current) => sameService || (result.data.services.some((service) => service.id === current) ? current : result.data.services[0]?.id || ''));
        });
        return () => { alive = false; };
        // eslint-disable-next-line react-hooks/exhaustive-deps -- reload only when the target changes
    }, [targetKey]);

    const professionals = useMemo(() => (data?.professionals || []).filter((item) => item.serviceIds.includes(serviceId)), [data, serviceId]);
    const upcoming = useMemo(() => (data?.appointments || []).filter((item) => item.status === 'confirmed' && Date.parse(item.end) > loadedAt)
        .sort((a, b) => a.start.localeCompare(b.start)), [data, loadedAt]);
    const past = useMemo(() => (data?.appointments || []).filter((item) => !upcoming.includes(item)).slice(0, 5), [data, upcoming]);
    const groups = useMemo(() => (slots && data ? groupSlotsByDay(slots, data.timeZone) : []), [slots, data]);

    const search = async () => {
        if (!serviceId || searching) return;
        setSearching(true); setSelected(null);
        const result = await searchSlots(target, serviceId, professionalId || null);
        setSearching(false);
        if (result.success) setSlots(result.data);
        else { setSlots(null); toast.error(result.error); }
    };

    const reload = async () => {
        const result = await getScheduling(target);
        if (result.success) { setData(result.data); setLoadedAt(Date.parse(result.data.loadedAt)); }
    };

    const movingItem = useMemo(() => (rescheduling ? upcoming.find((item) => item.id === rescheduling) ?? null : null), [rescheduling, upcoming]);

    const startRescheduling = (item: AppointmentView) => {
        setRescheduling(item.id);
        const sameService = data?.services.find((service) => service.name === item.serviceName)?.id;
        if (sameService) setServiceId(sameService);
        setSlots(null); setSelected(null);
    };

    const book = async () => {
        if (!selected || busy) return;
        setBusy(true);
        const notifyContact = notify && canNotify;
        const result = movingItem
            ? await rescheduleSlot(target, movingItem.id, { serviceId, slotRef: selected.ref, notifyContact })
            : await bookSlot(target, { serviceId, slotRef: selected.ref, notifyContact });
        setBusy(false);
        if (!result.success) {
            toast.error(result.error);
            await search();
            return;
        }
        const leadMoved = 'leadMoved' in result.data ? Boolean(result.data.leadMoved) : false;
        toast.success(movingItem ? 'Remarcado. O horário anterior foi cancelado.' : leadMoved ? 'Agendado. O lead foi para Avaliação agendada.' : 'Agendado.');
        if (result.data.notifyError) toast.error(`O aviso ao contato não foi enviado: ${result.data.notifyError}`);
        setSelected(null); setSlots(null); setRescheduling(null);
        await reload();
        onChanged({ leadMoved });
    };

    const cancel = async (appointment: AppointmentView) => {
        setBusy(true);
        const result = await cancelAppointment(target, appointment.id);
        setBusy(false);
        setConfirmCancel(null);
        if (!result.success) { toast.error(result.error); return; }
        toast.success('Agendamento cancelado.');
        await reload();
        onChanged({ leadMoved: false });
    };

    return (
        <>
                <SheetHeader className="border-b border-border p-4">
                    <SheetTitle>{movingItem ? 'Remarcar' : 'Agendar'}</SheetTitle>
                    <SheetDescription>{contactName}{data ? ` · ${data.providerLabel}` : ''}</SheetDescription>
                </SheetHeader>
                <div className="min-h-0 flex-1 space-y-5 overflow-y-auto p-4">
                    {!data && !error && <p className="ds-type-label text-muted-foreground">Carregando a agenda...</p>}
                    {error && <p role="alert" className="ds-type-body text-destructive">{error}</p>}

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
                                            {item.status === 'cancelled' ? ' · Cancelado' : Date.parse(item.end) <= loadedAt ? ' · Passou' : ''}
                                            {item.bookedBy === 'agent' ? ' · pelo assistente' : ''}
                                            {item.attendance === 'attended' ? ' · Veio' : item.attendance === 'no_show' ? ' · Faltou' : ''}
                                            {item.contactConfirmed ? ' · Contato confirmou' : item.reminder === 'sent' ? ' · Lembrete enviado' : item.reminder === 'failed' ? ' · Lembrete não enviado' : ''}
                                        </p>
                                        {upcoming.includes(item) && (confirmCancel === item.id ? (
                                            <div className="mt-2 flex flex-wrap items-center gap-2">
                                                <span className="ds-type-label text-foreground">Cancelar este horário?</span>
                                                <Button type="button" size="sm" variant="destructive" disabled={busy} onClick={() => cancel(item)}>Cancelar horário</Button>
                                                <Button type="button" size="sm" variant="ghost" onClick={() => setConfirmCancel(null)}>Manter</Button>
                                            </div>
                                        ) : (
                                            <div className="mt-1 -ml-2 flex flex-wrap gap-1">
                                                {!data.blocked && (
                                                    <Button type="button" size="sm" variant={rescheduling === item.id ? 'secondary' : 'ghost'} onClick={() => startRescheduling(item)} aria-pressed={rescheduling === item.id}>
                                                        <CalendarClock className="h-4 w-4" /> Remarcar
                                                    </Button>
                                                )}
                                                <Button type="button" size="sm" variant="ghost" onClick={() => setConfirmCancel(item.id)}>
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
                            <div className="grid gap-3">
                                <label className="space-y-1">
                                    <span className="ds-type-label text-muted-foreground">Serviço</span>
                                    <ThemeSelect value={serviceId} onChange={(event) => { setServiceId(event.target.value); setProfessionalId(''); setSlots(null); setSelected(null); }} className="h-10 w-full">
                                        {data.services.map((service) => <option key={service.id} value={service.id}>{`${service.name} (${service.durationMinutes} min)`}</option>)}
                                    </ThemeSelect>
                                </label>
                                <label className="space-y-1">
                                    <span className="ds-type-label text-muted-foreground">Profissional</span>
                                    <ThemeSelect value={professionalId} onChange={(event) => { setProfessionalId(event.target.value); setSlots(null); setSelected(null); }} className="h-10 w-full">
                                        <option value="">Qualquer profissional</option>
                                        {professionals.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                                    </ThemeSelect>
                                </label>
                            </div>
                            <Button type="button" variant="outline" onClick={search} disabled={!serviceId || searching}>
                                {searching ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />} Ver horários livres
                            </Button>

                            {slots && slots.length === 0 && <p className="ds-type-label text-muted-foreground">Nenhum horário livre no período da agenda.</p>}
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
                                                            onClick={() => setSelected(slot)}
                                                            className={`focus-ring min-h-10 rounded-[var(--radius-control)] border px-3 py-1.5 text-left ds-type-label transition-colors ${active ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-background text-foreground hover:bg-muted'}`}
                                                        >
                                                            <span className="font-semibold">{formatSlotHour(slot.start, data.timeZone)}</span>
                                                            {!professionalId && <span className={active ? '' : 'text-muted-foreground'}> · {slot.professionalName}</span>}
                                                        </button>
                                                    );
                                                })}
                                            </div>
                                        </div>
                                    ))}
                                </div>
                            )}
                        </section>
                    )}
                </div>

                {data && !data.blocked && selected && (
                    <footer className="space-y-3 border-t border-border p-4">
                        <p className="ds-type-body text-foreground">
                            <strong className="font-semibold">{formatSlotTime(selected.start, data.timeZone)}</strong> · {selected.serviceName} com {selected.professionalName}
                        </p>
                        <label className={`flex items-start gap-2 ds-type-label ${canNotify ? 'text-foreground' : 'text-muted-foreground'}`}>
                            <input type="checkbox" className="mt-0.5 h-4 w-4 accent-[var(--color-primary)]" checked={notify && canNotify} disabled={!canNotify} onChange={(event) => setNotify(event.target.checked)} />
                            <span>
                                Avisar o contato pelo WhatsApp
                                {!canNotify && <span className="block">Só dá para avisar até 24 horas depois da última mensagem do contato no WhatsApp.</span>}
                            </span>
                        </label>
                        <Button type="button" className="w-full" onClick={book} disabled={busy}>
                            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <CalendarCheck className="h-4 w-4" />} {movingItem ? 'Confirmar remarcação' : 'Confirmar agendamento'}
                        </Button>
                    </footer>
                )}
        </>
    );
}
