'use client';

import { useCallback, useEffect, useState } from 'react';
import { Loader2, Lock, Send, Smile } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { cn } from '@/lib/utils';
import { SURVEY_REASON_LABELS, type SurveyStatus } from '@/config/patient-survey';
import { getLeadSurveys, sendLeadSurvey, setLeadSurveyOptOut } from '@/app/(dashboard)/leads/survey-actions';
import type { LeadSurveyView } from '@/services/PatientSurveyService';

const STATUS_LABELS: Record<SurveyStatus, string> = {
    waiting: 'Aguardando envio', sent: 'Enviada, sem resposta', answered: 'Respondida', expired: 'Não respondeu', cancelled: 'Cancelada',
};
const date = (iso: string) => new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short', year: 'numeric' }).format(new Date(iso));

type State = { key: string; allowed: false } | { key: string; allowed: true; surveys: LeadSurveyView[] | null; optedOut: boolean; error: string | null };

/**
 * Pesquisa de satisfação on the patient's record: the answers, a button to
 * send one now and "não enviar pesquisas". Administrators only; nothing
 * shows for anyone else.
 */
export function PatientSurveys({ leadId }: { leadId: string }) {
    const [state, setState] = useState<State | null>(null);
    const [busy, setBusy] = useState(false);

    const load = useCallback(() => {
        getLeadSurveys(leadId)
            .then((result) => {
                if (!result.allowed) setState({ key: leadId, allowed: false });
                else if ('error' in result) setState({ key: leadId, allowed: true, surveys: null, optedOut: false, error: result.error });
                else setState({ key: leadId, allowed: true, surveys: result.surveys, optedOut: result.optedOut, error: null });
            })
            .catch(() => setState({ key: leadId, allowed: false }));
    }, [leadId]);
    useEffect(() => { load(); }, [load]);

    const current = state?.key === leadId ? state : null;
    if (!current?.allowed) return null;

    const send = async () => {
        setBusy(true);
        const result = await sendLeadSurvey(leadId).catch(() => ({ success: false as const, error: 'Não foi possível enviar agora.' }));
        setBusy(false);
        if (!result.success) { toast.error(result.error); return; }
        if (result.sent) toast.success('Pesquisa enviada pelo WhatsApp.');
        else toast.info(`${result.note || 'Não deu para enviar agora.'} Ela ficou em Hoje → Pesquisas para enviar.`);
        load();
    };
    const toggleOptOut = async (optedOut: boolean) => {
        const result = await setLeadSurveyOptOut(leadId, optedOut).catch(() => ({ success: false }));
        if (!result.success) { toast.error('Não foi possível salvar agora.'); return; }
        load();
    };

    return (
        <section aria-labelledby={`patient-surveys-${leadId}`} className="space-y-2" data-qa-region="patient-surveys">
            <div className="flex items-center justify-between gap-2">
                <h3 id={`patient-surveys-${leadId}`} className="flex items-center gap-1.5 ds-type-body font-semibold text-foreground">
                    <Smile aria-hidden="true" className="size-4 text-muted-foreground" /> Pesquisa de satisfação
                </h3>
                <span className="flex items-center gap-1 ds-type-label text-muted-foreground"><Lock aria-hidden="true" className="size-3" /> Só administradores</span>
            </div>
            {current.error && <p role="alert" className="ds-type-label text-destructive">{current.error}</p>}
            {!current.surveys && !current.error && <p role="status" className="ds-type-label text-muted-foreground">Carregando…</p>}
            {current.surveys && current.surveys.length === 0 && (
                <p className="rounded-[var(--radius-control)] border border-dashed border-border p-3 ds-type-label text-muted-foreground">Nenhuma pesquisa enviada ainda.</p>
            )}
            {current.surveys && current.surveys.length > 0 && (
                <ol className="space-y-2">
                    {current.surveys.map((survey) => (
                        <li key={survey.id} className={cn('space-y-1.5 rounded-[var(--radius-control)] border bg-surface-subtle p-3', survey.alert === 'open' ? 'border-destructive/40' : 'border-border')}>
                            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 ds-type-label text-muted-foreground">
                                <span className="font-semibold text-foreground">{date(survey.answeredAt ?? survey.createdAt)}</span>
                                <span aria-hidden="true">·</span><span>{SURVEY_REASON_LABELS[survey.reason]}</span>
                                {survey.professionalName && <><span aria-hidden="true">·</span><span>{survey.professionalName}</span></>}
                                <span className={cn('ml-auto rounded-full px-2 ds-type-metadata font-semibold',
                                    survey.status === 'answered' ? (survey.alert ? 'bg-destructive-subtle text-destructive-readable' : 'bg-success-subtle text-success-readable') : 'bg-muted text-muted-foreground')}>
                                    {survey.status === 'answered' && survey.alert ? (survey.alert === 'open' ? 'Nota baixa, sem retorno' : 'Nota baixa, retorno feito') : STATUS_LABELS[survey.status]}
                                </span>
                            </p>
                            {survey.answers.length > 0 && (
                                <ul className="space-y-0.5">
                                    {survey.answers.map((answer) => (
                                        <li key={answer.text} className="flex justify-between gap-3 ds-type-label text-foreground">
                                            <span className="min-w-0 [overflow-wrap:anywhere]">{answer.text}</span>
                                            <span className="shrink-0 font-semibold tabular-nums">{answer.score}/5</span>
                                        </li>
                                    ))}
                                </ul>
                            )}
                            {survey.nps !== null && <p className="ds-type-label text-foreground">{`Recomendaria a clínica: ${survey.nps}/10`}</p>}
                            {survey.comment && <p className="whitespace-pre-line rounded-[var(--radius-control)] bg-background p-2 ds-type-body text-foreground [overflow-wrap:anywhere]">“{survey.comment}”</p>}
                            {survey.alertNote && <p className="ds-type-label text-muted-foreground">{`Retorno: ${survey.alertNote}`}</p>}
                        </li>
                    ))}
                </ol>
            )}
            <div className="flex flex-wrap items-center justify-between gap-3">
                <label className="flex items-center gap-2 ds-type-label text-foreground">
                    <Switch checked={current.optedOut} onCheckedChange={(value) => void toggleOptOut(value)} aria-label="Não enviar pesquisas para este paciente" />
                    Não enviar pesquisas
                </label>
                <Button type="button" variant="outline" size="sm" disabled={busy || current.optedOut} onClick={() => void send()}>
                    {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Enviar pesquisa agora
                </Button>
            </div>
        </section>
    );
}
