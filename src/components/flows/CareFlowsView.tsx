'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import {
    ArrowDown, CalendarClock, CheckCircle2, CircleDashed, Clock, GitBranch, Loader2, MessageCircle, PauseCircle, Play, Settings2, Sparkles, Zap,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { runLeadInactivityRule, saveLeadFunnelSettings } from '@/app/(dashboard)/settings/actions';
import {
    CARE_FLOW_STATE_LABELS, careFlows, type CareFlow, type CareFlowFacts, type CareFlowStep,
} from '@/config/care-flows';
import { DEFAULT_LEAD_RETURN_MONTHS, LEAD_INACTIVITY_DAY_OPTIONS, LEAD_RETURN_MONTH_OPTIONS, type StoredLeadFunnelSettings } from '@/config/lead-funnel';
import { DEFAULT_SCHEDULING_SETTINGS, reminderTimingLabel, type SchedulingSettings } from '@/config/scheduling';

const STEP_ICONS = { trigger: Zap, wait: Clock, action: MessageCircle, branch: GitBranch, outcome: CheckCircle2 } as const;
const STEP_LABELS = { trigger: 'Quando', wait: 'Espera', action: 'Faz', branch: 'Se', outcome: 'Resultado' } as const;
const STATE_TONE = {
    on: 'bg-success/10 text-success-readable',
    off: 'bg-muted text-muted-foreground',
    setup: 'bg-warning/10 text-warning-readable',
} as const;
const STATE_ICON = { on: CheckCircle2, off: PauseCircle, setup: CircleDashed } as const;
const SELECT_CLASS = 'focus-ring h-9 min-w-0 rounded-[var(--radius-control)] border border-input bg-background px-2 ds-type-body text-foreground';

function Step({ step, last }: { step: CareFlowStep; last: boolean }) {
    const Icon = STEP_ICONS[step.kind];
    return (
        <li className="relative flex gap-3">
            <div className="flex flex-col items-center">
                <span aria-hidden="true" className={`flex size-8 shrink-0 items-center justify-center rounded-full ${step.kind === 'trigger' ? 'bg-primary text-primary-foreground' : 'bg-primary/10 text-primary'}`}>
                    <Icon className="size-4" />
                </span>
                {!last && <span aria-hidden="true" className="my-1 w-px flex-1 bg-border" />}
            </div>
            <div className={`min-w-0 flex-1 ${last ? '' : 'pb-4'}`}>
                <p className="ds-type-label font-semibold uppercase tracking-wide text-muted-foreground">{STEP_LABELS[step.kind]}</p>
                <p className="ds-type-body font-medium text-foreground">{step.title}</p>
                {step.detail && <p className="ds-type-label text-muted-foreground">{step.detail}</p>}
                {step.branches && (
                    <ul className="mt-2 grid gap-2 sm:grid-cols-2">
                        {step.branches.map((branch) => (
                            <li key={branch.label} className="rounded-[var(--radius-control)] border border-border bg-surface-subtle p-2">
                                <p className="flex items-center gap-1 ds-type-label font-semibold text-foreground"><ArrowDown aria-hidden="true" className="size-3.5" />{branch.label}</p>
                                <p className="ds-type-label text-muted-foreground">{branch.title}</p>
                            </li>
                        ))}
                    </ul>
                )}
            </div>
        </li>
    );
}

function FlowCard({ flow, children }: { flow: CareFlow; children?: React.ReactNode }) {
    const StateIcon = STATE_ICON[flow.state];
    return (
        <section aria-labelledby={`flow-${flow.key}`} data-qa-flow={flow.key} className="flex flex-col gap-4 rounded-[var(--radius-panel)] border border-border bg-card p-4">
            <header className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                    <h2 id={`flow-${flow.key}`} className="flex-1 ds-type-section-title font-semibold text-foreground">{flow.name}</h2>
                    <span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 ds-type-label font-semibold ${STATE_TONE[flow.state]}`}>
                        <StateIcon aria-hidden="true" className="size-3.5" />{CARE_FLOW_STATE_LABELS[flow.state]}
                    </span>
                </div>
                <p className="ds-type-body text-muted-foreground">{flow.summary}</p>
                <p className="ds-type-label text-foreground">{flow.stateNote}</p>
            </header>
            <ol aria-label={`Passos de ${flow.name}`} className="flex-1">
                {flow.steps.map((step, index) => <Step key={index} step={step} last={index === flow.steps.length - 1} />)}
            </ol>
            <footer className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
                {children}
                <Button asChild variant="ghost" size="sm" className="ml-auto"><Link href={flow.settingsHref}><Settings2 /> {flow.settingsLabel}</Link></Button>
            </footer>
        </section>
    );
}

export interface CareFlowsViewProps {
    scheduling: SchedulingSettings | null;
    funnelSettings: StoredLeadFunnelSettings;
    facts: Omit<CareFlowFacts, 'reminder' | 'inactivityDays' | 'returnMonths'>;
    /** The funnel has a discharge stage: "Quem pode voltar" can be set. */
    hasClosedStage: boolean;
    canEdit: boolean;
}

/** Fluxos: the clinic's automatic steps as flows, with the switches that drive them. */
export function CareFlowsView({ scheduling: initialScheduling, funnelSettings: initialFunnel, facts, hasClosedStage, canEdit }: CareFlowsViewProps) {
    const scheduling = initialScheduling;
    const [funnel, setFunnel] = useState(initialFunnel);
    const [saving, setSaving] = useState<'inactivity' | 'return' | 'run' | null>(null);

    const reminder = useMemo(() => scheduling?.reminder ?? DEFAULT_SCHEDULING_SETTINGS.reminder, [scheduling]);
    // "Quem pode voltar": 0 is off; absent is the default.
    const storedReturn = funnel.returnMonths === undefined || funnel.returnMonths === null ? DEFAULT_LEAD_RETURN_MONTHS : Number(funnel.returnMonths);
    const returnMonths = hasClosedStage && storedReturn > 0 ? storedReturn : null;
    const flows = useMemo(() => careFlows({ ...facts, reminder, inactivityDays: funnel.inactivityDays ?? null, returnMonths }), [facts, reminder, funnel.inactivityDays, returnMonths]);

    const saveReturn = async (months: number) => {
        setSaving('return');
        const result = await saveLeadFunnelSettings({ ...funnel, returnMonths: months }).catch(() => ({ success: false as const, error: 'Você não tem permissão para mudar este fluxo.' }));
        setSaving(null);
        if (!result.success) { toast.error('error' in result && result.error ? String(result.error) : 'Não foi possível salvar.'); return; }
        setFunnel({ ...funnel, returnMonths: months });
        toast.success(months ? `Quem pode voltar: ${months} ${months === 1 ? 'mês' : 'meses'} depois da alta.` : 'Quem pode voltar desligado.');
    };

    const runNow = async () => {
        setSaving('run');
        try {
            const result = await runLeadInactivityRule();
            if (!result.success) { toast.error(result.error); return; }
            toast.success(result.moved === 0 ? 'Ninguém estava sem resposta há tempo suficiente.'
                : result.moved === 1 ? '1 pessoa saiu da fila por falta de resposta.' : `${result.moved} pessoas saíram da fila por falta de resposta.`);
        } catch {
            toast.error('Você não tem permissão para aplicar a regra.');
        } finally {
            setSaving(null);
        }
    };

    const saveInactivity = async (days: number | null) => {
        setSaving('inactivity');
        const result = await saveLeadFunnelSettings({ ...funnel, inactivityDays: days }).catch(() => ({ success: false as const, error: 'Você não tem permissão para mudar este fluxo.' }));
        setSaving(null);
        if (!result.success) { toast.error('error' in result && result.error ? String(result.error) : 'Não foi possível salvar.'); return; }
        setFunnel({ ...funnel, inactivityDays: days ?? undefined });
        toast.success(days ? `Contato sem resposta: ${days} dias.` : 'Contato sem resposta desligado.');
    };

    const on = flows.filter((flow) => flow.state === 'on').length;
    const busy = (key: 'inactivity' | 'return' | 'run') => saving === key && <Loader2 aria-label="Salvando" className="size-4 animate-spin text-muted-foreground" />;

    return (
        <div className="space-y-4" data-qa-region="care-flows">
            <section aria-label="Resumo dos fluxos" className="flex flex-wrap items-center gap-3 rounded-[var(--radius-panel)] border border-border bg-card p-4">
                <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary"><Sparkles className="size-5" /></span>
                <div className="min-w-0 flex-1">
                    <p className="ds-type-body font-semibold text-foreground">{on} de {flows.length} fluxos ligados</p>
                    <p className="ds-type-label text-muted-foreground">
                        As mensagens e mudanças automáticas saem uma vez por dia, às {facts.dailyRunLabel}. Conversas e respostas do assistente acontecem na hora.
                    </p>
                </div>
                {!canEdit && <p className="ds-type-label text-muted-foreground">Só administradores mudam os fluxos.</p>}
            </section>
            <div className="grid gap-4 lg:grid-cols-2">
                {flows.map((flow) => (
                    <FlowCard key={flow.key} flow={flow}>
                        {flow.key === 'confirmation' && facts.agendaReady && (
                            <p className="ds-type-label text-muted-foreground">
                                {reminder.enabled ? `${reminderTimingLabel(reminder.hoursBefore)}, às ${reminder.sendHour}h.` : 'Desligado.'} Muda em Agenda → Lembrete.
                            </p>
                        )}
                        {flow.key === 'no-answer' && canEdit && (
                            <>
                                <label htmlFor="flow-inactivity-days" className="ds-type-body text-foreground">Prazo</label>
                                <select id="flow-inactivity-days" value={funnel.inactivityDays ? String(funnel.inactivityDays) : ''} disabled={saving !== null}
                                    onChange={(event) => void saveInactivity(event.target.value ? Number(event.target.value) : null)} className={SELECT_CLASS}>
                                    <option value="">Desligado</option>
                                    {LEAD_INACTIVITY_DAY_OPTIONS.map((days) => <option key={days} value={days}>{days} dias</option>)}
                                </select>
                                {busy('inactivity')}
                                {funnel.inactivityDays ? (
                                    <Button type="button" variant="outline" size="sm" disabled={saving !== null} onClick={() => void runNow()}>
                                        {saving === 'run' ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Play aria-hidden="true" />} Aplicar agora
                                    </Button>
                                ) : null}
                            </>
                        )}
                        {flow.key === 'no-show' && canEdit && hasClosedStage && (
                            <>
                                <label htmlFor="flow-return-months" className="ds-type-body text-foreground">Quem pode voltar</label>
                                <select id="flow-return-months" value={String(returnMonths ?? 0)} disabled={saving !== null}
                                    onChange={(event) => void saveReturn(Number(event.target.value))} className={SELECT_CLASS}>
                                    <option value="0">Desligado</option>
                                    {LEAD_RETURN_MONTH_OPTIONS.map((months) => <option key={months} value={months}>{months} {months === 1 ? 'mês' : 'meses'} depois da alta</option>)}
                                </select>
                                {busy('return')}
                            </>
                        )}
                        {flow.key === 'confirmation' && !facts.agendaReady && (
                            <p className="flex items-center gap-1 ds-type-label text-muted-foreground"><CalendarClock aria-hidden="true" className="size-3.5" /> Cadastre serviços, profissionais e horários.</p>
                        )}
                    </FlowCard>
                ))}
            </div>
        </div>
    );
}
