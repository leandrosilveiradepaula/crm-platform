'use client';

import Link from 'next/link';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Laptop, Loader2, MessagesSquare, Save } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ThemeSelect } from '@/components/ui/theme/ThemeComponents';
import { setOnlineSwitchReason, type TodayOverview } from '@/app/(dashboard)/hoje/actions';
import type { OnlineSwitchAlert } from '@/config/online-switch';

/** One patient who switched to online, with a ready message and the reason to record. */
function OnlineSwitchRow({ item, reasons, onSaved }: { item: OnlineSwitchAlert & { canNote: boolean }; reasons: string[]; onSaved: () => void }) {
    const canNote = item.canNote;
    const [reason, setReason] = useState('');
    const [note, setNote] = useState('');
    const [saving, setSaving] = useState(false);
    const save = async () => {
        if (!reason) return;
        setSaving(true);
        try {
            const result = await setOnlineSwitchReason(item.appointmentId, reason, canNote ? note : null);
            if (!result.success) { toast.error(result.error); return; }
            toast.success('Motivo registrado.');
            onSaved();
        } catch {
            toast.error('Não foi possível salvar o motivo.');
        } finally {
            setSaving(false);
        }
    };
    const id = `online-switch-${item.appointmentId}`;
    return (
        <li className="space-y-2 border-t border-border px-4 py-3">
            <div className="flex flex-wrap items-start justify-between gap-2">
                <span className="flex min-w-[12rem] flex-1 items-start gap-3">
                    <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-info-subtle text-info" aria-hidden="true"><Laptop className="size-4" /></span>
                    <span className="min-w-0">
                        <Link href={`/leads?lead=${item.leadId}`} className="focus-ring block truncate rounded-[var(--radius-control)] ds-type-body font-semibold text-foreground hover:underline">{item.leadName}</Link>
                        <span className="block ds-type-label text-muted-foreground">Vinha presencial · {item.detail}{item.professionalName ? ` · com ${item.professionalName}` : ''}</span>
                    </span>
                </span>
                <Button asChild size="sm" variant="outline">
                    <Link href={`/atendimento?lead=${item.leadId}&rascunho=online`}><MessagesSquare className="h-4 w-4" /> Perguntar o motivo</Link>
                </Button>
            </div>
            <div className="flex flex-wrap items-center gap-2 pl-11">
                <label htmlFor={`${id}-reason`} className="ds-type-label text-muted-foreground">Motivo</label>
                <ThemeSelect id={`${id}-reason`} value={reason} disabled={saving} onChange={(event) => setReason(event.target.value)} className="h-8 w-auto max-w-full">
                    <option value="">Ainda não sei</option>
                    {reasons.map((option) => <option key={option} value={option}>{option}</option>)}
                </ThemeSelect>
                {reason && (
                    <>
                        {canNote && <Input id={`${id}-note`} aria-label="Observação (opcional)" placeholder="Observação (opcional)" value={note} maxLength={300} disabled={saving}
                            onChange={(event) => setNote(event.target.value)} className="h-8 min-w-[10rem] flex-1" />}
                        <Button type="button" size="sm" onClick={() => void save()} disabled={saving}>
                            {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Salvar
                        </Button>
                    </>
                )}
            </div>
        </li>
    );
}

/**
 * "Mudaram para online": patients who come in person and had sessions in a
 * row online. The reception asks why and records it; the row then leaves.
 * Shows nothing when the alert is off or nobody switched.
 */
export function OnlineSwitchPanel({ data }: { data: TodayOverview['onlineSwitch'] }) {
    const router = useRouter();
    const [hidden, setHidden] = useState<Set<string>>(new Set());
    if (!data || data.sessions === 0) return null;
    const items = data.items.filter((item) => !hidden.has(item.appointmentId));
    return (
        <section aria-labelledby="today-online-switch" data-qa-region="today-online-switch" className="flex min-w-0 flex-col rounded-[var(--radius-panel)] border border-border bg-card shadow-card-ui">
            <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 pb-3 pt-4">
                <h2 id="today-online-switch" className="ds-type-section-title font-semibold text-foreground">Mudaram para online</h2>
                <span className="ds-type-label text-muted-foreground">{`vinham presencial e fizeram ${data.sessions} ou mais sessões seguidas online · pergunte o motivo`}</span>
            </header>
            {items.length === 0
                ? <p className="border-t border-border px-4 py-3 ds-type-body text-muted-foreground">Ninguém trocou o presencial pelo online.</p>
                : (
                    <ul>
                        {items.map((item) => (
                            <OnlineSwitchRow key={item.appointmentId} item={item} reasons={data.reasons}
                                onSaved={() => { setHidden((current) => new Set(current).add(item.appointmentId)); router.refresh(); }} />
                        ))}
                    </ul>
                )}
        </section>
    );
}
