'use client';

import { useEffect, useMemo, useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Building2, CalendarDays, ChevronLeft, ChevronRight, Info, Loader2, Undo2, Video } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SchedulingSheet } from '@/components/inbox/SchedulingSheet';
import { ExternalAgendaActions } from '@/components/agenda/ExternalAgendaActions';
import { AgendaAlertsPanel } from '@/components/agenda/AgendaAlertsPanel';
import { ThemeSelect } from '@/components/ui/theme/ThemeComponents';
import { MyAgendaClosedTimes } from '@/components/agenda/MyAgendaClosedTimes';
import { MyPatientHistory } from '@/components/agenda/MyPatientHistory';
import { UndoAttendanceDialog } from '@/components/agenda/UndoAttendanceDialog';
import { announceRebuild } from '@/components/financeiro/announce-rebuild';
import { MINOR_PENDING_LABEL } from '@/config/patient-minor';
import { getMyAttendanceCharge, markMyAttendance, setMyAppointmentModality, setMyAppointmentPlace, type MyAgendaAppointment, type MyAgendaDay } from '@/app/(dashboard)/minha-agenda/actions';
import {
    MY_AGENDA_SITUATION_HELP, MY_AGENDA_SITUATION_LABELS, daySummary, longDayLabel, shiftDay, shortDayLabel, situationOf,
    type MyAgendaSituation,
} from '@/config/my-agenda';
import { APPOINTMENT_MODALITY_LABELS, APPOINTMENT_PLACES, APPOINTMENT_PLACE_LABELS, canMarkAttendance, formatSlotHour, type AppointmentAttendance, type AppointmentModality, type AppointmentPlace } from '@/config/scheduling';

const SITUATION_CLASS: Record<MyAgendaSituation, string> = {
    booked: 'ds-situation-booked',
    confirmed: 'ds-situation-confirmed',
    attended: 'ds-situation-attended',
    no_show: 'ds-situation-no_show',
    cancelled: 'ds-situation-cancelled',
};
const SITUATION_ORDER: MyAgendaSituation[] = ['booked', 'confirmed', 'attended', 'no_show', 'cancelled'];
const PERSON_DOT = ['bg-person-1', 'bg-person-2', 'bg-person-3', 'bg-person-4', 'bg-person-5'] as const;

const dayHref = (date: string, professionalId: string | null) =>
    `/minha-agenda?dia=${date}${professionalId ? `&profissional=${encodeURIComponent(professionalId)}` : ''}`;

function ModalityIcon({ modality, className }: { modality: AppointmentModality; className?: string }) {
    return modality === 'online'
        ? <Video aria-hidden="true" className={className} />
        : <Building2 aria-hidden="true" className={className} />;
}

export function MyAgendaView({ day }: { day: MyAgendaDay }) {
    const router = useRouter();
    const now = useMemo(() => Date.parse(day.serverNow), [day.serverNow]);
    const appointments = useMemo(() => day.appointments ?? [], [day.appointments]);
    const counts = useMemo(() => daySummary(appointments), [appointments]);
    const [busy, setBusy] = useState<string | null>(null);
    const [undoing, setUndoing] = useState<{ item: MyAgendaAppointment; charge: 'open' | 'paid' } | null>(null);
    const [managing, setManaging] = useState<MyAgendaAppointment | null>(null);
    const [changing, setChanging] = useState<{ item: MyAgendaAppointment; kind: 'cancel' | 'reschedule' } | null>(null);
    const dayStripRef = useRef<HTMLOListElement>(null);
    const [, startTransition] = useTransition();
    const professional = day.professionals.find((item) => item.id === day.professionalId) ?? null;
    const strip = useMemo(() => Array.from({ length: 7 }, (_, index) => shiftDay(day.date, index - 3)), [day.date]);
    const active = appointments.filter((item) => item.status === 'confirmed').length;

    useEffect(() => {
        const stripElement = dayStripRef.current;
        const selected = stripElement?.querySelector<HTMLElement>('[aria-current="date"]');
        if (!stripElement || !selected) return;
        const stripRect = stripElement.getBoundingClientRect();
        const selectedRect = selected.getBoundingClientRect();
        if (selectedRect.left < stripRect.left || selectedRect.right > stripRect.right) {
            stripElement.scrollLeft += selectedRect.left - stripRect.left - (stripRect.width - selectedRect.width) / 2;
        }
    }, [day.date, day.professionalId]);

    const run = async (key: string, action: () => Promise<{ success: true } | { success: false; error: string }>, done: string) => {
        setBusy(key);
        const result = await action().catch(() => ({ success: false as const, error: 'Não foi possível salvar. Tente de novo.' }));
        setBusy(null);
        if (!result.success) { toast.error(result.error); return; }
        toast.success(done);
        startTransition(() => router.refresh());
    };
    const attendance = (item: MyAgendaAppointment, value: AppointmentAttendance | null) =>
        run(`${item.id}:attendance`, async () => {
            const result = await markMyAttendance(item.id, value);
            if (result.success && result.charges) announceRebuild(result.charges);
            return result;
        }, value === 'attended' ? 'Marcado: veio.' : value === 'no_show' ? 'Marcado: faltou.' : 'Marcação desfeita.');
    // Undoing a marked presence asks first when the consultation is already in a charge.
    const undo = async (item: MyAgendaAppointment) => {
        setBusy(`${item.id}:attendance`);
        const result = await getMyAttendanceCharge(item.id).catch(() => ({ success: false as const, error: 'Não foi possível conferir agora.' }));
        setBusy(null);
        if (!result.success) { toast.error(result.error); return; }
        if (result.charge) setUndoing({ item, charge: result.charge });
        else void attendance(item, null);
    };
    const modality = (item: MyAgendaAppointment, value: AppointmentModality | null) =>
        run(`${item.id}:modality`, () => setMyAppointmentModality(item.id, value), value ? `Marcado como ${APPOINTMENT_MODALITY_LABELS[value].toLowerCase()}.` : 'Modalidade apagada.');

    const place = (item: MyAgendaAppointment, value: AppointmentPlace | null) =>
        run(`${item.id}:place`, () => setMyAppointmentPlace(item.id, value), value ? `Local: ${APPOINTMENT_PLACE_LABELS[value].toLowerCase()}.` : 'Local apagado (conta como clínica).');

    if (!day.professionals.length) {
        return (
            <section className="mx-auto flex max-w-xl flex-col items-center gap-3 rounded-[var(--radius-panel)] border border-border bg-card p-8 text-center" data-qa-region="my-agenda-empty">
                <span className="flex size-12 items-center justify-center rounded-full bg-muted text-muted-foreground"><CalendarDays aria-hidden="true" className="h-6 w-6" /></span>
                <h1 className="ds-type-section-title font-semibold text-foreground">Sua agenda ainda não está ligada</h1>
                <p className="ds-type-body text-muted-foreground">
                    Peça a um administrador para escolher o seu nome de profissional em Configurações, Equipe, no botão Editar ao lado do seu nome.
                </p>
            </section>
        );
    }

    return (
        <div className="mx-auto w-full max-w-5xl space-y-4" data-qa-region="my-agenda">
            <header className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                        <h1 className="ds-type-page-title font-bold text-foreground">{day.isOwn ? 'Minha agenda' : 'Agenda do profissional'}</h1>
                        <p className="ds-type-body text-muted-foreground">{longDayLabel(day.date)}</p>
                    </div>
                    {day.isOwn && <AgendaAlertsPanel />}
                    {day.professionals.length > 1 ? (
                        <div className="flex items-center gap-2">
                            <span aria-hidden="true" className={`size-3 shrink-0 rounded-full ${professional ? PERSON_DOT[professional.color - 1] : 'bg-border'}`} />
                            <label htmlFor="my-agenda-professional" className="sr-only">Profissional</label>
                            <ThemeSelect id="my-agenda-professional" value={day.professionalId ?? ''} className="h-11 min-w-48"
                                onChange={(event) => router.push(dayHref(day.date, event.target.value))}>
                                {day.professionals.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                            </ThemeSelect>
                        </div>
                    ) : professional && (
                        <span className="flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1.5 ds-type-body font-semibold text-foreground">
                            <span aria-hidden="true" className={`size-3 rounded-full ${PERSON_DOT[professional.color - 1]}`} />
                            {professional.name}
                        </span>
                    )}
                </div>

                <nav aria-label="Dias" className="flex items-center gap-1">
                    <Button asChild variant="outline" size="icon" className="shrink-0"><Link href={dayHref(shiftDay(day.date, -1), day.professionalId)} aria-label="Dia anterior"><ChevronLeft className="h-5 w-5" /></Link></Button>
                    <ol ref={dayStripRef} className="flex min-w-0 flex-1 gap-1 overflow-x-auto py-1">
                        {strip.map((date) => {
                            const current = date === day.date;
                            return (
                                <li key={date} className="flex-1">
                                    <Link href={dayHref(date, day.professionalId)} aria-current={current ? 'date' : undefined}
                                        className={`flex min-h-11 min-w-14 flex-col items-center justify-center rounded-[var(--radius-control)] border px-2 py-1 text-metadata-ui font-semibold ${current ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card text-foreground hover:bg-muted'}`}>
                                        <span>{shortDayLabel(date)}</span>
                                        {date === day.today && <span className={current ? 'text-primary-foreground' : 'text-primary'}>Hoje</span>}
                                    </Link>
                                </li>
                            );
                        })}
                    </ol>
                    <Button asChild variant="outline" size="icon" className="shrink-0"><Link href={dayHref(shiftDay(day.date, 1), day.professionalId)} aria-label="Próximo dia"><ChevronRight className="h-5 w-5" /></Link></Button>
                </nav>
                <p className="text-metadata-ui text-muted-foreground md:hidden">Deslize os dias ou use as setas para mudar de data.</p>
                {day.date !== day.today && (
                    <Button asChild variant="ghost" size="sm"><Link href={dayHref(day.today, day.professionalId)}>Voltar para hoje</Link></Button>
                )}
            </header>

            {day.provider === 'clinica_total' && (
                <p role="note" className="flex items-start gap-2 rounded-[var(--radius-control)] border border-border bg-card p-3 text-metadata-ui text-muted-foreground">
                    <Info aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
                    {day.source === 'crm'
                        ? 'A agenda oficial ainda é o Clínica Total. Aqui aparecem os horários marcados pelo CRM.'
                        : day.unlinked
                            ? 'A agenda vem do Clínica Total, mas este profissional ainda não foi ligado ao cadastro de lá. A recepção liga em Configurações → Agenda.'
                            : 'Agenda lida do Clínica Total. Presença, remarcação e cancelamento continuam sendo feitos lá.'}
                </p>
            )}

            <details className="rounded-[var(--radius-panel)] border border-border bg-card p-3">
                <summary className="focus-ring cursor-pointer rounded-[var(--radius-control)] text-metadata-ui font-semibold text-foreground">O que cada cor quer dizer</summary>
                <ul className="mt-2 grid grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))] gap-2">
                    {SITUATION_ORDER.map((situation) => (
                        <li key={situation} className={`rounded-[var(--radius-control)] px-3 py-2 ${SITUATION_CLASS[situation]}`}>
                            <span className="block text-metadata-ui font-bold">{MY_AGENDA_SITUATION_LABELS[situation]}</span>
                            <span className="block text-metadata-ui">{MY_AGENDA_SITUATION_HELP[situation]}</span>
                        </li>
                    ))}
                </ul>
            </details>

            {day.appointments === null ? (
                <p role="status" className="rounded-[var(--radius-panel)] border border-border bg-card p-6 ds-type-body text-muted-foreground">Não foi possível carregar a agenda agora. Tente de novo em instantes.</p>
            ) : appointments.length === 0 ? (
                <p className="rounded-[var(--radius-panel)] border-2 border-dashed border-border p-8 text-center ds-type-body text-muted-foreground">Nenhum paciente neste dia.</p>
            ) : (
                <>
                    <p className="ds-type-body text-muted-foreground" aria-live="polite">
                        {active === 1 ? '1 atendimento' : `${active} atendimentos`}
                        {counts.attended ? `, ${counts.attended} ${counts.attended === 1 ? 'veio' : 'vieram'}` : ''}
                        {counts.no_show ? `, ${counts.no_show} ${counts.no_show === 1 ? 'faltou' : 'faltaram'}` : ''}
                    </p>
                    {day.minorCheckFailed && <p role="status" className="ds-type-label text-warning-readable">Não foi possível conferir as autorizações de menores.</p>}
                    <ul className="space-y-3">
                        {appointments.map((item) => {
                            const situation = situationOf(item);
                            const started = canMarkAttendance(item, now);
                            const working = busy?.startsWith(item.id) ?? false;
                            return (
                                <li key={item.id} className={`rounded-[var(--radius-panel)] ${SITUATION_CLASS[situation]}`} data-qa-situation={situation}>
                                  <details>
                                    <summary className="focus-ring cursor-pointer list-none rounded-[var(--radius-panel)] p-4" aria-label={`Abrir ações de ${item.leadName ?? 'paciente sem cadastro'}, ${formatSlotHour(item.start, day.timeZone)}, ${MY_AGENDA_SITUATION_LABELS[situation]}, ${item.serviceName}${item.modality ? `, ${APPOINTMENT_MODALITY_LABELS[item.modality]}` : ''}${item.unit ? `, ${item.unit}` : ''}`}>
                                      <span className="font-bold">{formatSlotHour(item.start, day.timeZone)} · {item.leadName ?? 'Paciente sem cadastro'}</span>
                                      <span className="ml-2 text-metadata-ui">{MY_AGENDA_SITUATION_LABELS[situation]}</span>
                                      <span className="mt-1 block text-metadata-ui">{[item.serviceName, item.modality ? APPOINTMENT_MODALITY_LABELS[item.modality] : null, item.unit].filter(Boolean).join(' · ')}</span>
                                      {(item.seriesId || item.isSimulated) && <span className="mt-1 block text-metadata-ui">{[item.seriesId ? 'Toda semana' : null, item.isSimulated ? 'Simulado' : null].filter(Boolean).join(' · ')}</span>}
                                      {item.minorPending && <span className="mt-1 block text-metadata-ui font-bold">{MINOR_PENDING_LABEL}</span>}
                                    </summary>
                                    <div className="border-t border-current/20 p-4">
                                    {item.status === 'confirmed' && item.videoUrl && (
                                        <Button asChild type="button" variant="outline" className="mb-2 min-h-11 w-full border-current bg-transparent">
                                            <a href={item.videoUrl} target="_blank" rel="noopener noreferrer"><Video aria-hidden="true" className="h-4 w-4" /> Abrir sala da teleconsulta</a>
                                        </Button>
                                    )}
                                    {item.status === 'confirmed' && item.source !== 'clinica_total' && (
                                        <div className="flex flex-wrap gap-2">
                                            {item.attendance ? (
                                                <Button type="button" variant="outline" className="min-h-11 flex-1 border-current bg-transparent" disabled={working}
                                                    onClick={() => void undo(item)}>
                                                    {busy === `${item.id}:attendance` ? <Loader2 className="h-4 w-4 animate-spin" /> : <Undo2 className="h-4 w-4" />} Desfazer
                                                </Button>
                                            ) : (
                                                <>
                                                    <button type="button" disabled={working || !started} title={!started ? 'Disponível após o início do horário.' : undefined} onClick={() => attendance(item, 'attended')}
                                                        className="ds-situation-solid-attended min-h-11 flex-1 rounded-[var(--radius-control)] px-4 ds-type-body font-bold disabled:opacity-60">Veio</button>
                                                    <button type="button" disabled={working || !started} title={!started ? 'Disponível após o início do horário.' : undefined} onClick={() => attendance(item, 'no_show')}
                                                        className="ds-situation-solid-no_show min-h-11 flex-1 rounded-[var(--radius-control)] px-4 ds-type-body font-bold disabled:opacity-60">Faltou{!item.isSimulated && ' (cobrável)'}</button>
                                                </>
                                            )}
                                            <div role="group" aria-label="Online ou presencial" className="flex flex-1 basis-56 gap-1 rounded-[var(--radius-control)] bg-background/60 p-1">
                                                {(['in_person', 'online'] as const).map((value) => (
                                                    <button key={value} type="button" disabled={working} aria-pressed={item.modality === value}
                                                        onClick={() => modality(item, item.modality === value ? null : value)}
                                                        className={`flex min-h-9 flex-1 items-center justify-center gap-1.5 rounded-[var(--radius-control)] px-3 text-metadata-ui font-semibold ${item.modality === value ? 'bg-card text-foreground shadow-[var(--shadow-card)]' : 'text-current'}`}>
                                                        <ModalityIcon modality={value} className="h-4 w-4" />{APPOINTMENT_MODALITY_LABELS[value]}
                                                    </button>
                                                ))}
                                            </div>
                                            {item.modality !== 'online' && (
                                                <div role="group" aria-label="Local do atendimento" className="flex flex-1 basis-56 gap-1 rounded-[var(--radius-control)] bg-background/60 p-1">
                                                    {APPOINTMENT_PLACES.map((value) => (
                                                        <button key={value} type="button" disabled={working} aria-pressed={item.place === value}
                                                            onClick={() => place(item, item.place === value ? null : value)}
                                                            className={`flex min-h-9 flex-1 items-center justify-center rounded-[var(--radius-control)] px-3 text-metadata-ui font-semibold ${item.place === value ? 'bg-card text-foreground shadow-[var(--shadow-card)]' : 'text-muted-foreground'}`}>
                                                            {APPOINTMENT_PLACE_LABELS[value]}
                                                        </button>
                                                    ))}
                                                </div>
                                            )}
                                        </div>
                                    )}
                                    {day.canManageAgenda && item.leadId && item.source !== 'clinica_total' && (
                                        <div className="mt-2 flex flex-wrap gap-2">
                                            <Button asChild type="button" variant="outline"><Link href={`/leads?lead=${item.leadId}`}>Abrir ficha</Link></Button>
                                            <Button type="button" variant="outline" onClick={() => setManaging(item)}>Gerenciar agendamento</Button>
                                            {item.status === 'confirmed' && Date.parse(item.start) > now && <>
                                                <Button type="button" variant="outline" onClick={() => setChanging({ item, kind: 'reschedule' })}>Remarcar</Button>
                                                <Button type="button" variant="outline" onClick={() => setChanging({ item, kind: 'cancel' })}>Cancelar</Button>
                                            </>}
                                        </div>
                                    )}
                                    {item.leadId && item.source !== 'clinica_total' && <MyPatientHistory leadId={item.leadId} />}
                                    {item.source === 'clinica_total' && <ExternalAgendaActions canManage={day.canManageAgenda} />}
                                    </div>
                                  </details>
                                </li>
                            );
                        })}
                    </ul>
                </>
            )}

            <UndoAttendanceDialog charge={undoing?.charge ?? null} onClose={() => setUndoing(null)}
                onConfirm={() => { const item = undoing!.item; setUndoing(null); void attendance(item, null); }} />

            {managing?.leadId && <SchedulingSheet open onOpenChange={(open) => { if (!open) setManaging(null); }}
                target={{ leadId: managing.leadId }} contactName={managing.leadName || 'Contato'} onChanged={() => router.refresh()} />}
            {changing?.item.leadId && <SchedulingSheet open onOpenChange={(open) => { if (!open) setChanging(null); }}
                target={{ leadId: changing.item.leadId }} contactName={changing.item.leadName || 'Contato'}
                cancelId={changing.kind === 'cancel' ? changing.item.id : null} rescheduleId={changing.kind === 'reschedule' ? changing.item.id : null} onChanged={() => router.refresh()} />}

            {day.professionalId && <MyAgendaClosedTimes professionalId={day.professionalId} date={day.date} isOwn={day.isOwn} />}


        </div>
    );
}
