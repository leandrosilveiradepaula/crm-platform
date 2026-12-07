'use client';

import { useState } from 'react';
import { CheckCircle2, Loader2, Lock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { PATIENT_SURVEY_LIMITS } from '@/config/patient-survey';

export const SCORE_WORDS = ['Muito ruim', 'Ruim', 'Regular', 'Bom', 'Ótimo'] as const;

export interface SurveyFormView {
    clinic: string;
    logoUrl: string | null;
    intro: string;
    thanks: string;
    patientFirstName: string;
    questions: Array<{ id: string; text: string }>;
    nps: string | null;
    comment: string | null;
}

type Submit = (answers: { scores: Record<string, number>; nps: number | null; comment: string }) => Promise<{ ok: true; thanks: string } | { ok: false; message: string }>;

const choice = 'flex cursor-pointer select-none items-center justify-center rounded-[var(--radius-control)] border text-center font-semibold transition-colors focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-2 focus-within:ring-offset-background';

/**
 * The patient's satisfaction survey: 1-to-5 ratings with big touch targets,
 * the 0-to-10 recommendation and an optional comment. Every question can be
 * skipped. In the settings preview it shows the same page without sending.
 */
export function SurveyForm({ view, onSubmit, onOptOut, preview = false }: { view: SurveyFormView; onSubmit?: Submit; onOptOut?: () => Promise<boolean>; preview?: boolean }) {
    const [scores, setScores] = useState<Record<string, number>>({});
    const [nps, setNps] = useState<number | null>(null);
    const [comment, setComment] = useState('');
    const [sending, setSending] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [done, setDone] = useState<string | null>(null);
    const [optedOut, setOptedOut] = useState(false);
    const empty = !Object.keys(scores).length && nps === null && !comment.trim();

    const submit = async (event: React.FormEvent) => {
        event.preventDefault();
        if (preview || !onSubmit) return;
        if (empty) { setError('Responda pelo menos uma pergunta.'); return; }
        setSending(true);
        setError(null);
        const result = await onSubmit({ scores, nps, comment }).catch(() => ({ ok: false as const, message: 'Não foi possível enviar agora. Tente de novo.' }));
        setSending(false);
        if (result.ok) setDone(result.thanks);
        else setError(result.message);
    };

    const optOut = async () => {
        if (preview || !onOptOut) return;
        const ok = await onOptOut().catch(() => false);
        if (ok) setOptedOut(true);
        else setError('Não foi possível registrar o pedido agora. Tente de novo.');
    };

    if (done) {
        return (
            <div role="status" className="space-y-3 py-6 text-center">
                <CheckCircle2 aria-hidden="true" className="mx-auto size-12 text-success-readable" />
                <p className="ds-type-section-title font-semibold text-foreground">{done}</p>
            </div>
        );
    }

    return (
        <form onSubmit={submit} className="space-y-6" aria-describedby="survey-intro" noValidate>
            <div className="space-y-1">
                <p className="ds-type-section-title font-semibold text-foreground">{view.patientFirstName ? `Olá, ${view.patientFirstName}!` : 'Olá!'}</p>
                {view.intro && <p id="survey-intro" className="ds-type-body text-muted-foreground">{view.intro}</p>}
            </div>

            {view.questions.map((question, index) => (
                <fieldset key={question.id} className="space-y-2">
                    <legend className="ds-type-body font-semibold text-foreground">{`${index + 1}. ${question.text}`}</legend>
                    <div className="grid grid-cols-5 gap-1.5 sm:gap-2">
                        {SCORE_WORDS.map((word, i) => {
                            const value = i + 1;
                            const checked = scores[question.id] === value;
                            return (
                                <label key={value} className={cn(choice, 'min-h-14 flex-col gap-0.5 px-1 py-2', checked ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-surface-raised text-foreground hover:border-primary/60')}>
                                    <input type="radio" className="sr-only" name={`q-${question.id}`} value={value} checked={checked}
                                        onChange={() => setScores((previous) => ({ ...previous, [question.id]: value }))} />
                                    <span className="ds-type-section-title leading-none tabular-nums">{value}</span>
                                    <span className={cn('ds-type-metadata leading-tight', checked ? 'text-primary-foreground' : 'text-muted-foreground')}>{word}</span>
                                </label>
                            );
                        })}
                    </div>
                </fieldset>
            ))}

            {view.nps && (
                <fieldset className="space-y-2">
                    <legend className="ds-type-body font-semibold text-foreground">{`${view.questions.length + 1}. ${view.nps}`}</legend>
                    <div className="grid grid-cols-6 gap-1.5 sm:grid-cols-11">
                        {Array.from({ length: 11 }, (_, value) => {
                            const checked = nps === value;
                            return (
                                <label key={value} className={cn(choice, 'h-11 tabular-nums', checked ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-surface-raised text-foreground hover:border-primary/60')}>
                                    <input type="radio" className="sr-only" name="nps" value={value} checked={checked} onChange={() => setNps(value)} aria-label={`${value} de 10`} />
                                    <span aria-hidden="true">{value}</span>
                                </label>
                            );
                        })}
                    </div>
                    <div className="flex justify-between text-metadata-ui text-muted-foreground" aria-hidden="true"><span>0 = não recomendaria</span><span>10 = recomendaria muito</span></div>
                </fieldset>
            )}

            {view.comment && (
                <div className="space-y-2">
                    <label htmlFor="survey-comment" className="block ds-type-body font-semibold text-foreground">{view.comment}</label>
                    <Textarea id="survey-comment" rows={4} maxLength={PATIENT_SURVEY_LIMITS.comment} value={comment} onChange={(event) => setComment(event.target.value)} />
                    <p className="text-right text-metadata-ui text-muted-foreground" aria-live="polite">{`${comment.length}/${PATIENT_SURVEY_LIMITS.comment}`}</p>
                </div>
            )}

            {error && <p role="alert" className="rounded-[var(--radius-control)] border border-destructive/40 bg-destructive-subtle p-3 ds-type-body text-destructive-readable">{error}</p>}

            <Button type="submit" size="lg" className="w-full" disabled={sending || preview} aria-disabled={empty || undefined}>
                {sending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : null}
                {preview ? 'Enviar (prévia)' : 'Enviar respostas'}
            </Button>

            <p className="flex items-start gap-2 text-metadata-ui text-muted-foreground">
                <Lock aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
                Suas respostas ficam só com a administração da clínica e não são mostradas ao profissional que atende você.
            </p>

            <div className="border-t border-border pt-4 text-center">
                {optedOut ? (
                    <p role="status" className="text-metadata-ui text-muted-foreground">Pronto. Você não vai mais receber pesquisas.</p>
                ) : (
                    <button type="button" onClick={() => void optOut()} disabled={preview}
                        className="focus-ring rounded-[var(--radius-control)] text-metadata-ui text-muted-foreground underline underline-offset-2 hover:text-foreground">
                        Não quero receber pesquisas
                    </button>
                )}
            </div>
        </form>
    );
}

/** The page frame (logo and clinic name) around the survey. */
export function SurveyFrame({ clinic, logoUrl, children }: { clinic: string; logoUrl: string | null; children: React.ReactNode }) {
    return (
        <main className="min-h-screen bg-background px-4 py-6 text-foreground sm:py-10">
            <div className="mx-auto w-full max-w-xl space-y-5">
                <header className="flex items-center gap-3">
                    {logoUrl
                        // eslint-disable-next-line @next/next/no-img-element
                        ? <img src={logoUrl} alt="" className="h-10 w-auto max-w-[8rem] rounded-[var(--radius-control)] bg-white object-contain p-1" />
                        : null}
                    <div className="min-w-0">
                        <p className="truncate ds-type-body font-semibold text-foreground">{clinic || 'Pesquisa de satisfação'}</p>
                        {clinic && <p className="text-metadata-ui text-muted-foreground">Pesquisa de satisfação</p>}
                    </div>
                </header>
                <section className="rounded-[var(--radius-panel)] border border-border bg-card p-4 shadow-[var(--shadow-card)] sm:p-6">{children}</section>
            </div>
        </main>
    );
}
