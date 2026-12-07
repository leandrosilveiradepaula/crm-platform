'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Check, Copy, Frown, Loader2, Send, Smile, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SURVEY_REASON_LABELS } from '@/config/patient-survey';
import { dismissSurvey, getSurveyLink, getSurveyToday, handleSurveyAlert, retrySurvey, type SurveyTodayResult } from '@/app/(dashboard)/leads/survey-actions';

const dayMonth = (iso: string) => new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short' }).format(new Date(iso));

/**
 * The satisfaction survey on "Hoje": low ratings to call back (administrators
 * only) and surveys that could not go out alone because the patient has not
 * written in the last 24 hours. Shows nothing when there is nothing to do.
 */
export function SurveyTodayPanel() {
    const [data, setData] = useState<SurveyTodayResult | null>(null);
    const [busy, setBusy] = useState<string | null>(null);

    const load = useCallback(() => {
        getSurveyToday().then(setData).catch(() => setData({ waiting: [], alerts: null }));
    }, []);
    useEffect(() => { load(); }, [load]);

    if (!data || (!data.waiting.length && !data.alerts?.length)) return null;

    const retry = async (id: string) => {
        setBusy(id);
        const result = await retrySurvey(id).catch(() => ({ success: false as const, error: 'Não foi possível enviar agora.' }));
        setBusy(null);
        if (!result.success) { toast.error(result.error); return; }
        if (result.sent) { toast.success('Pesquisa enviada.'); load(); }
        else toast.info(result.note || 'Ainda não deu para enviar. Copie o link e mande de outro jeito.');
    };
    const copy = async (id: string) => {
        const result = await getSurveyLink(id).catch(() => ({ success: false as const, error: 'Não foi possível copiar.' }));
        if (!result.success) { toast.error(result.error); return; }
        try { await navigator.clipboard.writeText(result.link); toast.success('Link copiado.'); }
        catch { toast.info(result.link); }
    };
    const dismiss = async (id: string) => {
        setBusy(id);
        const result = await dismissSurvey(id).catch(() => ({ success: false }));
        setBusy(null);
        if (result.success) load();
        else toast.error('Não foi possível tirar da lista.');
    };
    const handled = async (id: string) => {
        setBusy(id);
        const result = await handleSurveyAlert(id).catch(() => ({ success: false }));
        setBusy(null);
        if (result.success) { toast.success('Marcado como resolvido.'); load(); }
        else toast.error('Não foi possível marcar agora.');
    };

    return (
        <div className="grid gap-4 lg:grid-cols-2" data-qa-region="today-survey">
            {data.alerts && data.alerts.length > 0 && (
                <section aria-labelledby="today-survey-alerts" className="flex min-w-0 flex-col rounded-[var(--radius-panel)] border border-destructive/40 bg-card shadow-card-ui">
                    <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 pb-3 pt-4">
                        <h2 id="today-survey-alerts" className="ds-type-section-title font-semibold text-foreground">Pesquisa: nota baixa</h2>
                        <span className="ds-type-label text-muted-foreground">só administradores veem · ligar para o paciente</span>
                        <Link href="/leads/indicadores/satisfacao" className="focus-ring ml-auto rounded-[var(--radius-control)] ds-type-label font-semibold text-primary hover:underline">Ver satisfação</Link>
                    </header>
                    <ul>
                        {data.alerts.map((item) => (
                            <li key={item.id} className="space-y-2 border-t border-border px-4 py-3">
                                <div className="flex items-start gap-3">
                                    <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-destructive-subtle text-destructive-readable" aria-hidden="true"><Frown className="size-4" /></span>
                                    <div className="min-w-0 flex-1">
                                        {item.leadId
                                            ? <Link href={`/leads?lead=${item.leadId}`} className="focus-ring block truncate rounded-[var(--radius-control)] ds-type-body font-semibold text-foreground hover:underline">{item.leadName}</Link>
                                            : <span className="block truncate ds-type-body font-semibold text-foreground">{item.leadName}</span>}
                                        <span className="block ds-type-label text-muted-foreground">{`Respondeu em ${dayMonth(item.answeredAt)}${item.professionalName ? ` · atendido por ${item.professionalName}` : ''}`}</span>
                                        <ul className="mt-1 flex flex-wrap gap-1.5">
                                            {item.low.map((answer) => (
                                                <li key={answer.text} className="rounded-full bg-destructive-subtle px-2 ds-type-metadata font-semibold text-destructive-readable">{`${answer.score} · ${answer.text}`}</li>
                                            ))}
                                            {item.nps !== null && <li className="rounded-full bg-muted px-2 ds-type-metadata text-muted-foreground">{`Recomendação ${item.nps}/10`}</li>}
                                        </ul>
                                        {item.comment && <p className="mt-1.5 line-clamp-3 rounded-[var(--radius-control)] bg-surface-subtle p-2 ds-type-label text-foreground">“{item.comment}”</p>}
                                    </div>
                                </div>
                                <div className="flex flex-wrap justify-end gap-2">
                                    {item.leadId && (
                                        <Button asChild size="sm" variant="outline"><Link href={`/atendimento?lead=${item.leadId}`}>Abrir conversa</Link></Button>
                                    )}
                                    <Button type="button" size="sm" variant="outline" disabled={busy === item.id} onClick={() => void handled(item.id)}>
                                        {busy === item.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />} Resolvido
                                    </Button>
                                </div>
                            </li>
                        ))}
                    </ul>
                </section>
            )}
            {data.waiting.length > 0 && (
                <section aria-labelledby="today-survey-waiting" className="flex min-w-0 flex-col rounded-[var(--radius-panel)] border border-border bg-card shadow-card-ui">
                    <header className="flex flex-wrap items-baseline gap-x-3 gap-y-1 px-4 pb-3 pt-4">
                        <h2 id="today-survey-waiting" className="ds-type-section-title font-semibold text-foreground">Pesquisas para enviar</h2>
                        <span className="ds-type-label text-muted-foreground">o WhatsApp só deixa enviar se o paciente escreveu nas últimas 24 horas</span>
                    </header>
                    <ul>
                        {data.waiting.map((item) => (
                            <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-border px-4 py-2.5">
                                <span className="flex min-w-[12rem] flex-1 items-start gap-3">
                                    <span className="mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary" aria-hidden="true"><Smile className="size-4" /></span>
                                    <span className="min-w-0">
                                        {item.leadId
                                            ? <Link href={`/leads?lead=${item.leadId}`} className="focus-ring block truncate rounded-[var(--radius-control)] ds-type-body font-semibold text-foreground hover:underline">{item.leadName}</Link>
                                            : <span className="block truncate ds-type-body font-semibold text-foreground">{item.leadName}</span>}
                                        <span className="block truncate ds-type-label text-muted-foreground">{`${SURVEY_REASON_LABELS[item.reason]} · desde ${dayMonth(item.createdAt)}`}</span>
                                    </span>
                                </span>
                                <span className="flex shrink-0 gap-2">
                                    <Button type="button" size="sm" variant="outline" disabled={busy === item.id} onClick={() => void retry(item.id)}>
                                        {busy === item.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Enviar
                                    </Button>
                                    <Button type="button" size="sm" variant="outline" onClick={() => void copy(item.id)}><Copy className="h-4 w-4" /> Copiar link</Button>
                                    <Button type="button" size="icon" variant="ghost" aria-label={`Não enviar a pesquisa para ${item.leadName}`} disabled={busy === item.id} onClick={() => void dismiss(item.id)}><X className="h-4 w-4" /></Button>
                                </span>
                            </li>
                        ))}
                    </ul>
                </section>
            )}
        </div>
    );
}
