'use client';

import { useCallback, useEffect, useId, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { AlertTriangle, Ban, Loader2, LockKeyhole, Plus, Unlock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { ThemeInput, ThemeLabel, ThemeSelect } from '@/components/ui/theme/ThemeComponents';
import { closeMyAgenda, getMyAgendaBlocks, reopenMyAgenda, type MyAgendaBlocks } from '@/app/(dashboard)/minha-agenda/block-actions';
import { AGENDA_BLOCK_LIMITS, blockPeriodLabel, conflictLabel, type AgendaBlockView } from '@/config/agenda-blocks';

type Mode = 'hours' | 'day' | 'days';
const MODES: { value: Mode; label: string }[] = [
    { value: 'hours', label: 'Algumas horas' },
    { value: 'day', label: 'O dia todo' },
    { value: 'days', label: 'Vários dias' },
];

/**
 * "Fechar horário" in Minha agenda: the professional (or someone who manages
 * the agenda) closes some hours, a whole day or several days. Closed time is
 * not offered by the reception nor by the assistant. Patients already booked
 * are not cancelled: the reception is warned on "Hoje".
 */
export function MyAgendaClosedTimes({ professionalId, date, isOwn }: { professionalId: string; date: string; isOwn: boolean }) {
    const router = useRouter();
    const id = useId();
    const [data, setData] = useState<MyAgendaBlocks | null | undefined>(undefined);
    const [open, setOpen] = useState(false);
    const [mode, setMode] = useState<Mode>('hours');
    const [fromDate, setFromDate] = useState(date);
    const [toDate, setToDate] = useState(date);
    const [fromTime, setFromTime] = useState('08:00');
    const [toTime, setToTime] = useState('12:00');
    const [reason, setReason] = useState('');
    const [note, setNote] = useState('');
    const [saving, setSaving] = useState(false);
    const [reopening, setReopening] = useState<string | null>(null);

    const load = useCallback(() => {
        getMyAgendaBlocks(professionalId).then(setData, () => setData(null));
    }, [professionalId]);
    useEffect(() => { load(); }, [load]);

    const reset = () => { setOpen(false); setMode('hours'); setReason(''); setNote(''); setFromDate(date); setToDate(date); };

    const save = async (event: React.FormEvent) => {
        event.preventDefault();
        setSaving(true);
        const input = {
            fromDate,
            toDate: mode === 'days' ? toDate : fromDate,
            allDay: mode !== 'hours',
            fromTime: mode === 'hours' ? fromTime : null,
            toTime: mode === 'hours' ? toTime : null,
            reason: reason || null,
            note: isOwn ? note : null,
        };
        const result = await closeMyAgenda(professionalId, input).catch(() => ({ success: false as const, error: 'Não foi possível salvar. Tente de novo.' }));
        setSaving(false);
        if (!result.success) { toast.error(result.error); return; }
        toast.success(result.conflicts
            ? `Horário fechado. ${result.conflicts === 1 ? '1 paciente já estava marcado' : `${result.conflicts} pacientes já estavam marcados`}: a recepção foi avisada para remarcar.`
            : 'Horário fechado. Ninguém vai marcar nele.');
        if (result.incomplete) toast.warning('Período longo: a lista de pacientes já marcados pode estar incompleta. Confira a agenda desses dias.');
        reset();
        load();
        router.refresh();
    };

    const reopen = async (block: AgendaBlockView) => {
        setReopening(block.id);
        const result = await reopenMyAgenda(block.id).catch(() => ({ success: false as const, error: 'Não foi possível salvar. Tente de novo.' }));
        setReopening(null);
        if (!result.success) { toast.error(result.error); return; }
        toast.success('Horário aberto de novo.');
        load();
        router.refresh();
    };

    const blocks = data?.blocks ?? [];

    return (
        <section aria-labelledby={`${id}-title`} className="space-y-3 rounded-[var(--radius-panel)] border border-border bg-card p-4" data-qa-region="my-agenda-closed">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                    <h2 id={`${id}-title`} className="flex items-center gap-2 ds-type-section-title font-semibold text-foreground">
                        <Ban aria-hidden="true" className="h-5 w-5 text-muted-foreground" /> Horários fechados
                    </h2>
                    <p className="text-metadata-ui text-muted-foreground">Quando não puder atender. Ninguém marca paciente nesse tempo.</p>
                </div>
                {!open && (
                    <Button type="button" className="min-h-11" onClick={() => { setFromDate(date); setToDate(date); setOpen(true); }}>
                        <Plus className="h-4 w-4" /> Fechar horário
                    </Button>
                )}
            </div>

            {open && data && (
                <form onSubmit={save} className="space-y-3 rounded-[var(--radius-control)] border border-border bg-muted/40 p-3" aria-label="Fechar horário">
                    <div role="radiogroup" aria-label="O que fechar" className="flex gap-1 rounded-[var(--radius-control)] bg-background/60 p-1">
                        {MODES.map((item) => (
                            <button key={item.value} type="button" role="radio" aria-checked={mode === item.value} onClick={() => setMode(item.value)}
                                className={`min-h-10 flex-1 rounded-[var(--radius-control)] px-2 text-metadata-ui font-semibold ${mode === item.value ? 'bg-card text-foreground shadow-[var(--shadow-card)]' : 'text-muted-foreground'}`}>
                                {item.label}
                            </button>
                        ))}
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                        <div className={mode === 'days' ? '' : 'col-span-2 sm:col-span-1'}>
                            <ThemeLabel htmlFor={`${id}-from`}>{mode === 'days' ? 'Do dia' : 'Dia'}</ThemeLabel>
                            <ThemeInput id={`${id}-from`} type="date" required value={fromDate} min={undefined}
                                onChange={(event) => { setFromDate(event.target.value); if (toDate < event.target.value) setToDate(event.target.value); }} />
                        </div>
                        {mode === 'days' && (
                            <div>
                                <ThemeLabel htmlFor={`${id}-to`}>Até o dia</ThemeLabel>
                                <ThemeInput id={`${id}-to`} type="date" required value={toDate} min={fromDate} onChange={(event) => setToDate(event.target.value)} />
                            </div>
                        )}
                        {mode === 'hours' && (
                            <div className="col-span-2 grid grid-cols-2 gap-3 sm:col-span-1">
                                <div>
                                    <ThemeLabel htmlFor={`${id}-from-time`}>Das</ThemeLabel>
                                    <ThemeInput id={`${id}-from-time`} type="time" step={300} required value={fromTime} onChange={(event) => setFromTime(event.target.value)} />
                                </div>
                                <div>
                                    <ThemeLabel htmlFor={`${id}-to-time`}>Às</ThemeLabel>
                                    <ThemeInput id={`${id}-to-time`} type="time" step={300} required value={toTime} onChange={(event) => setToTime(event.target.value)} />
                                </div>
                            </div>
                        )}
                    </div>

                    <div>
                        <ThemeLabel htmlFor={`${id}-reason`}>Motivo (opcional)</ThemeLabel>
                        <ThemeSelect id={`${id}-reason`} value={reason} onChange={(event) => setReason(event.target.value)} className="h-11">
                            <option value="">Prefiro não dizer</option>
                            {data.reasons.map((item) => <option key={item} value={item}>{item}</option>)}
                        </ThemeSelect>
                    </div>

                    {isOwn && (
                        <div>
                            <ThemeLabel htmlFor={`${id}-note`} className="flex items-center gap-1.5"><LockKeyhole aria-hidden="true" className="h-3.5 w-3.5" /> Anotação só para você (opcional)</ThemeLabel>
                            <Textarea id={`${id}-note`} rows={2} maxLength={AGENDA_BLOCK_LIMITS.note} value={note} onChange={(event) => setNote(event.target.value)} />
                        </div>
                    )}

                    <div className="flex flex-wrap gap-2">
                        <Button type="submit" className="min-h-11 flex-1" disabled={saving}>
                            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Ban className="h-4 w-4" />} Fechar este horário
                        </Button>
                        <Button type="button" variant="outline" className="min-h-11" onClick={reset} disabled={saving}>Cancelar</Button>
                    </div>
                    <p className="text-metadata-ui text-muted-foreground">Se já houver paciente marcado, ninguém é desmarcado sozinho: a recepção recebe um aviso para remarcar.</p>
                </form>
            )}

            {data === undefined ? (
                <p className="text-metadata-ui text-muted-foreground" role="status">Carregando…</p>
            ) : data === null || data.blocks === null ? (
                <p className="text-metadata-ui text-muted-foreground" role="status">Não foi possível carregar os horários fechados agora.</p>
            ) : blocks.length === 0 ? (
                !open && <p className="text-metadata-ui text-muted-foreground">Nenhum horário fechado.</p>
            ) : (
                <ul className="space-y-2">
                    {blocks.map((block) => {
                        const pending = block.conflicts.length > 0 && !block.conflictsResolved;
                        return (
                            <li key={block.id} className="flex flex-wrap items-start justify-between gap-2 rounded-[var(--radius-control)] border border-border bg-muted/40 p-3">
                                <div className="min-w-0 space-y-0.5">
                                    <p className="ds-type-body font-semibold text-foreground">{blockPeriodLabel(block, data.timeZone)}</p>
                                    {block.reason && <p className="text-metadata-ui text-muted-foreground">{block.reason}</p>}
                                    {block.note && <p className="flex items-start gap-1.5 text-metadata-ui text-muted-foreground"><LockKeyhole aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" />{block.note}</p>}
                                    {pending && (
                                        <p className="flex items-start gap-1.5 text-metadata-ui text-warning-readable">
                                            <AlertTriangle aria-hidden="true" className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                                            <span>A recepção foi avisada para remarcar: {block.conflicts.map((item) => `${item.name} (${conflictLabel(item.start, data.timeZone)})`).join(', ')}</span>
                                        </p>
                                    )}
                                </div>
                                <Button type="button" variant="outline" size="sm" className="min-h-10" disabled={reopening === block.id} onClick={() => reopen(block)}>
                                    {reopening === block.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Unlock className="h-4 w-4" />} Abrir de novo
                                </Button>
                            </li>
                        );
                    })}
                </ul>
            )}
        </section>
    );
}
