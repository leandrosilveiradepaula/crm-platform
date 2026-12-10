'use client';

import { useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
    AlertTriangle, ArrowDown, ArrowUp, CalendarCheck, CheckCircle2, ClipboardList, CornerDownRight, HeartPulse, ListChecks, Loader2,
    MessageSquareText, Plus, Headset, Save, Settings2, ShieldCheck, Stethoscope, Trash2, UserCheck, UserPlus, Users, X, Zap,
} from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { saveServiceFlowsSettings } from '@/app/(dashboard)/settings/actions';
import {
    SERVICE_FLOW_ACTION_LABELS, SERVICE_FLOW_ACTION_TYPES, SERVICE_FLOW_AUDIENCES, SERVICE_FLOW_AUDIENCE_LABELS, SERVICE_FLOW_FIXED_OUTCOMES,
    SERVICE_FLOW_LIMITS, SERVICE_FLOW_STEP_KINDS, SERVICE_FLOW_TEAM_ROUTE, SERVICE_FLOW_STEP_KIND_LABELS, newServiceFlowId, serviceFlowIssues, serviceFlowOutcomeKey,
    type ServiceFlow, type ServiceFlowAction, type ServiceFlowActionType, type ServiceFlowAudience, type ServiceFlowOutcome, type ServiceFlowStep,
    type ServiceFlowStepKind, type ServiceFlowsSettings,
} from '@/config/service-flows';
import { professionalAgeLabel } from '@/config/scheduling';

const KIND_ICONS: Record<ServiceFlowStepKind, typeof Zap> = {
    choice: ListChecks, insurance: ShieldCheck, service: Stethoscope, form: UserPlus, triage: ClipboardList,
    professional: UserCheck, booking: CalendarCheck, info: MessageSquareText,
};
const SELECT_CLASS = 'focus-ring h-9 w-full min-w-0 rounded-[var(--radius-control)] border border-input bg-background px-2 ds-type-body text-foreground';
const FIELD_LABEL = 'ds-type-label font-semibold text-foreground';

export interface ServiceFlowsContext {
    stages: { key: string; label: string }[];
    insurance: string[];
    services: string[];
    units: string[];
    professionals: { id: string; name: string; services: string[]; units: string[]; ageMin: number | null; ageMax: number | null }[];
    agentCanBook: boolean;
    assistantReady: boolean;
}

function outcomesFor(kind: ServiceFlowStepKind): ServiceFlowOutcome[] {
    if (kind === 'choice') {
        return ['Sim', 'Não'].map((label) => ({ key: serviceFlowOutcomeKey(label), label, guidance: '', actions: [], next: null }));
    }
    return SERVICE_FLOW_FIXED_OUTCOMES[kind].map((fixed) => ({ ...fixed, guidance: '', actions: [], next: null }));
}

function newStep(kind: ServiceFlowStepKind): ServiceFlowStep {
    const label = SERVICE_FLOW_STEP_KIND_LABELS[kind].name;
    return {
        id: newServiceFlowId(), kind, title: label, goal: '', fieldLabel: label.slice(0, SERVICE_FLOW_LIMITS.field),
        fields: kind === 'form' ? ['Nome completo'] : [], questions: [],
        outcomes: outcomesFor(kind),
    };
}

/** "Fim do fluxo" or the title of the step an answer leads to. */
function targetLabel(flow: ServiceFlow, next: string | null) {
    return next ? flow.steps.find((step) => step.id === next)?.title ?? 'Fim do fluxo' : 'Fim do fluxo';
}

function actionText(action: ServiceFlowAction, stages: ServiceFlowsContext['stages']) {
    switch (action.type) {
        case 'move_stage': return `Jornada: ${stages.find((stage) => stage.key === action.stage)?.label ?? action.stage}`;
        case 'handoff': return 'Passa para a equipe';
        case 'task': return `Tarefa: ${action.title}`;
        case 'end': return 'Encerra o fluxo';
    }
}

/** A list of short texts (data to ask, triage questions) edited in place. */
function TextList({ id, label, items, max, length, placeholder, disabled, onChange }: {
    id: string; label: string; items: string[]; max: number; length: number; placeholder: string; disabled: boolean; onChange: (items: string[]) => void;
}) {
    const [draft, setDraft] = useState('');
    const add = () => {
        const value = draft.trim();
        if (!value || items.length >= max || items.some((item) => item.toLowerCase() === value.toLowerCase())) return;
        onChange([...items, value.slice(0, length)]);
        setDraft('');
    };
    return (
        <fieldset className="space-y-2">
            <legend className={FIELD_LABEL}>{label}</legend>
            <ol className="space-y-1.5">
                {items.map((item, index) => (
                    <li key={`${index}-${item}`} className="flex items-start gap-1.5">
                        <span className="mt-2 w-5 shrink-0 text-right ds-type-label text-muted-foreground">{index + 1}.</span>
                        {length > 100 ? (
                            <Textarea aria-label={`${label} ${index + 1}`} rows={2} className="min-h-0" value={item} maxLength={length} disabled={disabled}
                                onChange={(event) => onChange(items.map((current, at) => at === index ? event.target.value : current))} />
                        ) : (
                            <Input aria-label={`${label} ${index + 1}`} value={item} maxLength={length} disabled={disabled}
                                onChange={(event) => onChange(items.map((current, at) => at === index ? event.target.value : current))} />
                        )}
                        <Button type="button" variant="ghost" size="icon" aria-label={`Subir item ${index + 1}`} disabled={disabled || index === 0}
                            onClick={() => { const next = [...items]; [next[index - 1], next[index]] = [next[index], next[index - 1]]; onChange(next); }}><ArrowUp /></Button>
                        <Button type="button" variant="ghost" size="icon" aria-label={`Tirar item ${index + 1}`} disabled={disabled}
                            onClick={() => onChange(items.filter((_, at) => at !== index))}><X /></Button>
                    </li>
                ))}
            </ol>
            {items.length < max && (
                <div className="flex gap-1.5">
                    <label htmlFor={id} className="sr-only">Novo item em {label}</label>
                    <Input id={id} value={draft} maxLength={length} placeholder={placeholder} disabled={disabled}
                        onChange={(event) => setDraft(event.target.value)}
                        onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); add(); } }} />
                    <Button type="button" variant="outline" size="sm" disabled={disabled || !draft.trim()} onClick={add}><Plus /> Adicionar</Button>
                </div>
            )}
        </fieldset>
    );
}

function OutcomeEditor({ flow, step, outcome, context, disabled, onChange, onRemove }: {
    flow: ServiceFlow; step: ServiceFlowStep; outcome: ServiceFlowOutcome; context: ServiceFlowsContext; disabled: boolean;
    onChange: (patch: Partial<ServiceFlowOutcome>) => void; onRemove?: () => void;
}) {
    const base = `outcome-${step.id}-${outcome.key}`;
    const usedTypes = new Set<ServiceFlowActionType>(outcome.actions.filter((action) => action.type !== 'task').map((action) => action.type));
    const addAction = (type: ServiceFlowActionType) => {
        const action: ServiceFlowAction = type === 'move_stage' ? { type, stage: context.stages[0]?.key ?? '' }
            : type === 'handoff' ? { type, note: '' } : type === 'task' ? { type, title: 'Retornar o contato' } : { type };
        onChange({ actions: [...outcome.actions, action] });
    };
    const setAction = (index: number, action: ServiceFlowAction) => onChange({ actions: outcome.actions.map((current, at) => at === index ? action : current) });
    return (
        <li className="space-y-3 rounded-[var(--radius-control)] border border-border bg-surface-subtle p-3" data-qa-outcome={outcome.key}>
            <div className="flex items-center gap-2">
                <CornerDownRight aria-hidden="true" className="size-4 shrink-0 text-primary" />
                {step.kind === 'choice' ? (
                    <>
                        <label htmlFor={`${base}-label`} className="sr-only">Resposta</label>
                        <Input id={`${base}-label`} value={outcome.label} maxLength={SERVICE_FLOW_LIMITS.label} disabled={disabled}
                            onChange={(event) => onChange({ label: event.target.value })} />
                    </>
                ) : <p className="flex-1 ds-type-body font-semibold text-foreground">{outcome.label}</p>}
                {onRemove && <Button type="button" variant="ghost" size="icon" aria-label={`Tirar a resposta ${outcome.label}`} disabled={disabled} onClick={onRemove}><Trash2 /></Button>}
            </div>
            <div className="space-y-1">
                <label htmlFor={`${base}-guidance`} className={FIELD_LABEL}>O que o assistente diz</label>
                <Textarea id={`${base}-guidance`} rows={2} value={outcome.guidance} maxLength={SERVICE_FLOW_LIMITS.guidance} disabled={disabled}
                    placeholder="Opcional. Ex.: explique com cuidado e ofereça outra opção." onChange={(event) => onChange({ guidance: event.target.value })} />
            </div>
            {outcome.actions.length > 0 && (
                <ul className="space-y-2" aria-label="Ações">
                    {outcome.actions.map((action, index) => (
                        <li key={index} className="flex flex-wrap items-center gap-1.5">
                            <Zap aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />
                            <span className="flex-1 ds-type-label font-semibold text-foreground">{SERVICE_FLOW_ACTION_LABELS[action.type]}</span>
                            <Button type="button" variant="ghost" size="icon" aria-label={`Tirar a ação ${SERVICE_FLOW_ACTION_LABELS[action.type]}`} disabled={disabled}
                                onClick={() => onChange({ actions: outcome.actions.filter((_, at) => at !== index) })}><X /></Button>
                            <div className="basis-full">
                            {action.type === 'move_stage' && (
                                <>
                                    <label htmlFor={`${base}-stage-${index}`} className="sr-only">Etapa da jornada</label>
                                    <select id={`${base}-stage-${index}`} className={SELECT_CLASS} value={action.stage} disabled={disabled}
                                        onChange={(event) => setAction(index, { type: 'move_stage', stage: event.target.value })}>
                                        {!context.stages.some((stage) => stage.key === action.stage) && <option value={action.stage}>{action.stage} (não existe)</option>}
                                        {context.stages.map((stage) => <option key={stage.key} value={stage.key}>{stage.label}</option>)}
                                    </select>
                                </>
                            )}
                            {action.type === 'handoff' && (
                                <Input aria-label="Nota para a equipe" value={action.note} maxLength={SERVICE_FLOW_LIMITS.note} placeholder="Nota para a equipe (opcional)" disabled={disabled}
                                    onChange={(event) => setAction(index, { type: 'handoff', note: event.target.value })} />
                            )}
                            {action.type === 'task' && (
                                <Input aria-label="Título da tarefa" value={action.title} maxLength={SERVICE_FLOW_LIMITS.task} disabled={disabled}
                                    onChange={(event) => setAction(index, { type: 'task', title: event.target.value })} />
                            )}
                            </div>
                        </li>
                    ))}
                </ul>
            )}
            <div className="grid gap-2 sm:grid-cols-2">
                <div className="space-y-1">
                    <label htmlFor={`${base}-next`} className={FIELD_LABEL}>Depois vai para</label>
                    <select id={`${base}-next`} className={SELECT_CLASS} value={outcome.next ?? ''} disabled={disabled}
                        onChange={(event) => onChange({ next: event.target.value || null })}>
                        <option value="">Fim do fluxo</option>
                        {flow.steps.filter((item) => item.id !== step.id).map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
                    </select>
                </div>
                {outcome.actions.length < SERVICE_FLOW_LIMITS.actions && (
                    <div className="space-y-1">
                        <label htmlFor={`${base}-add-action`} className={FIELD_LABEL}>Adicionar ação</label>
                        <select id={`${base}-add-action`} className={SELECT_CLASS} value="" disabled={disabled}
                            onChange={(event) => { if (event.target.value) addAction(event.target.value as ServiceFlowActionType); }}>
                            <option value="">Escolha…</option>
                            {SERVICE_FLOW_ACTION_TYPES.filter((type) => !usedTypes.has(type)).map((type) => <option key={type} value={type}>{SERVICE_FLOW_ACTION_LABELS[type]}</option>)}
                        </select>
                    </div>
                )}
            </div>
        </li>
    );
}

function StepPanel({ flow, step, context, disabled, onChange, onKindChange, onRemove }: {
    flow: ServiceFlow; step: ServiceFlowStep; context: ServiceFlowsContext; disabled: boolean;
    onChange: (patch: Partial<ServiceFlowStep>) => void; onKindChange: (kind: ServiceFlowStepKind) => void; onRemove: () => void;
}) {
    const base = `step-${step.id}`;
    const setOutcome = (key: string, patch: Partial<ServiceFlowOutcome>) =>
        onChange({ outcomes: step.outcomes.map((outcome) => outcome.key === key ? { ...outcome, ...patch } : outcome) });
    const addChoice = () => {
        const label = `Opção ${step.outcomes.length + 1}`;
        let key = serviceFlowOutcomeKey(label);
        while (step.outcomes.some((outcome) => outcome.key === key)) key = `${key}-${step.outcomes.length}`;
        onChange({ outcomes: [...step.outcomes, { key, label, guidance: '', actions: [], next: null }] });
    };

    return (
        <div className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1">
                    <label htmlFor={`${base}-title`} className={FIELD_LABEL}>Nome da etapa</label>
                    <Input id={`${base}-title`} value={step.title} maxLength={SERVICE_FLOW_LIMITS.title} disabled={disabled} onChange={(event) => onChange({ title: event.target.value })} />
                </div>
                <div className="space-y-1">
                    <label htmlFor={`${base}-kind`} className={FIELD_LABEL}>Tipo</label>
                    <select id={`${base}-kind`} className={SELECT_CLASS} value={step.kind} disabled={disabled} onChange={(event) => onKindChange(event.target.value as ServiceFlowStepKind)}>
                        {SERVICE_FLOW_STEP_KINDS.map((kind) => <option key={kind} value={kind}>{SERVICE_FLOW_STEP_KIND_LABELS[kind].name}</option>)}
                    </select>
                </div>
            </div>
            <p className="ds-type-label text-muted-foreground">{SERVICE_FLOW_STEP_KIND_LABELS[step.kind].hint}</p>
            <div className="space-y-1">
                <label htmlFor={`${base}-goal`} className={FIELD_LABEL}>O que o assistente precisa descobrir ou fazer</label>
                <Textarea id={`${base}-goal`} rows={3} value={step.goal} maxLength={SERVICE_FLOW_LIMITS.goal} disabled={disabled}
                    placeholder="Ex.: descubra se a pessoa quer atendimento particular ou pelo plano de saúde." onChange={(event) => onChange({ goal: event.target.value })} />
            </div>
            <div className="space-y-1">
                <label htmlFor={`${base}-field`} className={FIELD_LABEL}>Nome da resposta na ficha</label>
                <Input id={`${base}-field`} value={step.fieldLabel} maxLength={SERVICE_FLOW_LIMITS.field} disabled={disabled} onChange={(event) => onChange({ fieldLabel: event.target.value })} />
            </div>

            {step.kind === 'insurance' && (
                <p className="ds-type-label text-muted-foreground">
                    Convênios aceitos: {context.insurance.length ? context.insurance.join(', ') : 'nenhum cadastrado'}. A lista e os valores ficam em Configurações → Agenda → Planos de saúde.
                </p>
            )}
            {step.kind === 'service' && (
                <p className="ds-type-label text-muted-foreground">
                    Serviços: {context.services.length ? context.services.join(', ') : 'nenhum cadastrado'}. A lista fica em Configurações → Agenda → Serviços.
                </p>
            )}
            {step.kind === 'form' && (
                <TextList id={`${base}-fields`} label="Dados que o assistente pede" items={step.fields} max={SERVICE_FLOW_LIMITS.fields} length={SERVICE_FLOW_LIMITS.label}
                    placeholder="Ex.: CPF" disabled={disabled} onChange={(fields) => onChange({ fields })} />
            )}
            {step.kind === 'triage' && (
                <>
                    <TextList id={`${base}-questions`} label="Perguntas da triagem, nesta ordem" items={step.questions} max={SERVICE_FLOW_LIMITS.questions} length={SERVICE_FLOW_LIMITS.question}
                        placeholder="Nova pergunta" disabled={disabled} onChange={(questions) => onChange({ questions })} />
                    <p className="flex items-start gap-1.5 ds-type-label text-muted-foreground">
                        <HeartPulse aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
                        O assistente faz as perguntas e registra as respostas, sem avaliar nem orientar. Ao sinal de risco, para o fluxo e chama a equipe.
                    </p>
                </>
            )}
            {step.kind === 'professional' && (
                <div className="space-y-2">
                    <p className={FIELD_LABEL}>Quem pode atender</p>
                    <p className="ds-type-label text-muted-foreground">O sistema só deixa passar quem atende o serviço, a unidade e a idade da pessoa. Tudo precisa bater.</p>
                    {context.professionals.length ? (
                        <ul className="divide-y divide-border rounded-[var(--radius-control)] border border-border">
                            {context.professionals.map((professional) => (
                                <li key={professional.id} className="space-y-0.5 p-2">
                                    <p className="ds-type-body font-medium text-foreground">{professional.name}</p>
                                    <p className="ds-type-label text-muted-foreground">
                                        {professionalAgeLabel(professional)} · {professional.units.length ? professional.units.join(', ') : 'Todas as unidades'}
                                        {' · '}{professional.services.length ? professional.services.join(', ') : 'Nenhum serviço'}
                                    </p>
                                </li>
                            ))}
                        </ul>
                    ) : <p className="ds-type-label text-muted-foreground">Nenhum profissional cadastrado.</p>}
                    <Button asChild variant="outline" size="sm"><Link href="/settings?tab=scheduling&area=professionals"><Settings2 /> Editar profissionais</Link></Button>
                </div>
            )}

            <section aria-labelledby={`${base}-outcomes`} className="space-y-2">
                <h3 id={`${base}-outcomes`} className="ds-type-body font-semibold text-foreground">Respostas e caminhos</h3>
                {step.kind !== 'choice' && <p className="ds-type-label text-muted-foreground">O sistema decide qual resposta vale; você escolhe o que acontece em cada uma.</p>}
                <ul className="space-y-2">
                    {step.outcomes.map((outcome) => (
                        <OutcomeEditor key={outcome.key} flow={flow} step={step} outcome={outcome} context={context} disabled={disabled}
                            onChange={(patch) => setOutcome(outcome.key, patch)}
                            onRemove={step.kind === 'choice' && step.outcomes.length > 2 ? () => onChange({ outcomes: step.outcomes.filter((item) => item.key !== outcome.key) }) : undefined} />
                    ))}
                </ul>
                {step.kind === 'choice' && step.outcomes.length < SERVICE_FLOW_LIMITS.outcomes && (
                    <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={addChoice}><Plus /> Adicionar resposta</Button>
                )}
            </section>

            <div className="border-t border-border pt-3">
                <Button type="button" variant="ghost" size="sm" className="text-destructive" disabled={disabled} onClick={onRemove}><Trash2 /> Excluir etapa</Button>
            </div>
        </div>
    );
}

function StepCard({ flow, step, index, selected, stages, issues, disabled, onSelect, onMove }: {
    flow: ServiceFlow; step: ServiceFlowStep; index: number; selected: boolean; stages: ServiceFlowsContext['stages']; issues: number; disabled: boolean;
    onSelect: () => void; onMove: (delta: -1 | 1) => void;
}) {
    const Icon = KIND_ICONS[step.kind];
    const last = index === flow.steps.length - 1;
    return (
        <li className="relative flex gap-3" data-qa-step={step.id}>
            <div className="flex flex-col items-center">
                <span aria-hidden="true" className={`flex size-8 shrink-0 items-center justify-center rounded-full ${selected ? 'bg-primary text-primary-foreground' : 'bg-primary/10 text-primary'}`}>
                    <Icon className="size-4" />
                </span>
                {!last && <span aria-hidden="true" className="my-1 w-px flex-1 bg-border" />}
            </div>
            <div className={`min-w-0 flex-1 ${last ? '' : 'pb-4'}`}>
                <div className={`rounded-[var(--radius-control)] border p-3 transition-colors ${selected ? 'border-primary bg-primary/5' : 'border-border bg-card hover:border-primary/40'}`}>
                    <div className="flex items-start gap-2">
                        <button type="button" onClick={onSelect} aria-pressed={selected} className="focus-ring min-w-0 flex-1 rounded-[var(--radius-control)] text-left">
                            <span className="block ds-type-label font-semibold uppercase tracking-wide text-muted-foreground">
                                {index === 0 ? 'Começa aqui · ' : ''}{SERVICE_FLOW_STEP_KIND_LABELS[step.kind].name}
                            </span>
                            <span className="block ds-type-body font-medium text-foreground">{step.title}</span>
                            {step.goal && <span className="block truncate ds-type-label text-muted-foreground">{step.goal}</span>}
                        </button>
                        {issues > 0 && <AlertTriangle aria-label={`${issues} ponto a revisar`} className="size-4 shrink-0 text-warning-readable" />}
                        <div className="flex shrink-0">
                            <Button type="button" variant="ghost" size="icon" aria-label={`Subir ${step.title}`} disabled={disabled || index === 0} onClick={() => onMove(-1)}><ArrowUp /></Button>
                            <Button type="button" variant="ghost" size="icon" aria-label={`Descer ${step.title}`} disabled={disabled || last} onClick={() => onMove(1)}><ArrowDown /></Button>
                        </div>
                    </div>
                    <ul className="mt-2 grid gap-2 sm:grid-cols-2" aria-label={`Caminhos de ${step.title}`}>
                        {step.outcomes.map((outcome) => (
                            <li key={outcome.key} className="rounded-[var(--radius-control)] border border-border bg-surface-subtle p-2">
                                <p className="flex items-center gap-1 ds-type-label font-semibold text-foreground"><CornerDownRight aria-hidden="true" className="size-3.5" />{outcome.label}</p>
                                <p className="ds-type-label text-muted-foreground">→ {targetLabel(flow, outcome.next)}</p>
                                {outcome.actions.length > 0 && (
                                    <p className="mt-1 flex flex-wrap gap-1">
                                        {outcome.actions.map((action, at) => (
                                            <span key={at} className="rounded-full bg-primary/10 px-2 py-0.5 ds-type-label text-primary">{actionText(action, stages)}</span>
                                        ))}
                                    </p>
                                )}
                            </li>
                        ))}
                    </ul>
                </div>
            </div>
        </li>
    );
}

/** Fluxos → Atendimento: the steps that guide the assistant, per audience, with their paths and actions. */
export function ServiceFlowsEditor({ initial, context, canEdit }: { initial: ServiceFlowsSettings; context: ServiceFlowsContext; canEdit: boolean }) {
    const [settings, setSettings] = useState(initial);
    const [saved, setSaved] = useState(() => JSON.stringify(initial));
    const [audience, setAudience] = useState<ServiceFlowAudience>('new_contact');
    const [selected, setSelected] = useState<string | null>(initial.flows[0]?.steps[0]?.id ?? null);
    const [newKind, setNewKind] = useState<ServiceFlowStepKind>('choice');
    const [saving, setSaving] = useState(false);
    const panel = useRef<HTMLDivElement>(null);
    const disabled = !canEdit || saving;

    const flow = settings.flows.find((item) => item.audience === audience)!;
    const step = flow.steps.find((item) => item.id === selected) ?? null;
    const dirty = JSON.stringify(settings) !== saved;
    const issues = useMemo(() => serviceFlowIssues(flow, {
        stageKeys: context.stages.map((stage) => stage.key), insurance: context.insurance, services: context.services,
        units: context.units, professionals: context.professionals, agentCanBook: context.agentCanBook,
    }), [flow, context]);

    const updateFlow = (patch: Partial<ServiceFlow>) => setSettings((current) => ({
        flows: current.flows.map((item) => item.audience === audience ? { ...item, ...patch } : item),
    }));
    const updateStep = (id: string, patch: Partial<ServiceFlowStep>) => updateFlow({ steps: flow.steps.map((item) => item.id === id ? { ...item, ...patch } : item) });
    const select = (id: string | null) => {
        setSelected(id);
        // On small screens the panel sits below the drawing.
        requestAnimationFrame(() => {
            if (window.matchMedia('(max-width: 1023px)').matches) panel.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
        });
    };
    const switchAudience = (next: ServiceFlowAudience) => {
        setAudience(next);
        setSelected(settings.flows.find((item) => item.audience === next)?.steps[0]?.id ?? null);
    };
    const addStep = () => {
        if (flow.steps.length >= SERVICE_FLOW_LIMITS.steps) return;
        const created = newStep(newKind);
        updateFlow({ steps: [...flow.steps, created] });
        select(created.id);
    };
    const removeStep = (id: string) => {
        const steps = flow.steps.filter((item) => item.id !== id).map((item) => ({
            ...item, outcomes: item.outcomes.map((outcome) => outcome.next === id ? { ...outcome, next: null } : outcome),
        }));
        updateFlow({ steps, enabled: flow.enabled && steps.length > 0 });
        setSelected(steps[0]?.id ?? null);
    };
    const moveStep = (id: string, delta: -1 | 1) => {
        const steps = [...flow.steps];
        const at = steps.findIndex((item) => item.id === id);
        const to = at + delta;
        if (at < 0 || to < 0 || to >= steps.length) return;
        [steps[at], steps[to]] = [steps[to], steps[at]];
        updateFlow({ steps });
    };
    const changeKind = (id: string, kind: ServiceFlowStepKind) => {
        const current = flow.steps.find((item) => item.id === id);
        if (!current || current.kind === kind) return;
        updateStep(id, { kind, outcomes: outcomesFor(kind), fields: kind === 'form' ? ['Nome completo'] : [], questions: [] });
    };
    const save = async () => {
        setSaving(true);
        const result = await saveServiceFlowsSettings(settings).catch(() => ({ success: false as const, error: 'Você não tem permissão para mudar os fluxos.' }));
        setSaving(false);
        if (!result.success) { toast.error(result.error); return; }
        setSettings(result.value);
        setSaved(JSON.stringify(result.value));
        toast.success('Fluxos salvos.');
    };

    return (
        <div className="space-y-4" data-qa-region="service-flows">
            <section aria-label="Entrada" className="rounded-[var(--radius-panel)] border border-border bg-card p-4">
                <div className="flex flex-wrap items-center gap-3">
                    <span aria-hidden="true" className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary text-primary-foreground"><Zap className="size-5" /></span>
                    <div className="min-w-0 flex-1">
                        <p className="ds-type-body font-semibold text-foreground">Chega uma mensagem e o sistema confere o telefone</p>
                        <p className="ds-type-label text-muted-foreground">Antes de o assistente responder, ele vê se é alguém da equipe, um paciente ou um contato novo, e segue pelo caminho de cada caso.</p>
                    </div>
                </div>
                <div className="mt-3 flex items-start gap-3 rounded-[var(--radius-control)] border border-dashed border-border p-3" data-qa-route="team">
                    <Headset aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-muted-foreground" />
                    <p className="min-w-0 flex-1">
                        <span className="block ds-type-body font-semibold text-foreground">{SERVICE_FLOW_TEAM_ROUTE.name}: direto para a atendente</span>
                        <span className="block ds-type-label text-muted-foreground">{SERVICE_FLOW_TEAM_ROUTE.hint}</span>
                    </p>
                    <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 ds-type-label font-semibold text-muted-foreground">Sem assistente</span>
                </div>
                <div role="tablist" aria-label="Quem escreveu" className="mt-2 grid gap-2 sm:grid-cols-2">
                    {SERVICE_FLOW_AUDIENCES.map((value) => {
                        const item = settings.flows.find((current) => current.audience === value)!;
                        const active = value === audience;
                        const Icon = value === 'new_contact' ? UserPlus : Users;
                        return (
                            <button key={value} type="button" role="tab" aria-selected={active} onClick={() => switchAudience(value)}
                                className={`focus-ring flex items-start gap-3 rounded-[var(--radius-control)] border p-3 text-left transition-colors ${active ? 'border-primary bg-primary/5' : 'border-border hover:border-primary/40'}`}>
                                <Icon aria-hidden="true" className="mt-0.5 size-5 shrink-0 text-primary" />
                                <span className="min-w-0 flex-1">
                                    <span className="block ds-type-body font-semibold text-foreground">{SERVICE_FLOW_AUDIENCE_LABELS[value].name}: {item.name}</span>
                                    <span className="block ds-type-label text-muted-foreground">{SERVICE_FLOW_AUDIENCE_LABELS[value].hint}</span>
                                </span>
                                <span className={`shrink-0 rounded-full px-2 py-0.5 ds-type-label font-semibold ${item.enabled ? 'bg-success/10 text-success-readable' : 'bg-muted text-muted-foreground'}`}>
                                    {item.enabled ? 'Ligado' : 'Desligado'}
                                </span>
                            </button>
                        );
                    })}
                </div>
            </section>

            <section aria-label={`Fluxo ${flow.name}`} className="space-y-3 rounded-[var(--radius-panel)] border border-border bg-card p-4">
                <div className="flex flex-wrap items-end gap-3">
                    <div className="min-w-[12rem] flex-1 space-y-1">
                        <label htmlFor="service-flow-name" className={FIELD_LABEL}>Nome do fluxo</label>
                        <Input id="service-flow-name" value={flow.name} maxLength={SERVICE_FLOW_LIMITS.name} disabled={disabled} onChange={(event) => updateFlow({ name: event.target.value })} />
                    </div>
                    <label className="flex h-9 items-center gap-2 ds-type-body text-foreground">
                        <Switch checked={flow.enabled} disabled={disabled || flow.steps.length === 0} onCheckedChange={(checked) => updateFlow({ enabled: checked })} aria-label={`Ligar o fluxo ${flow.name}`} />
                        Ligado
                    </label>
                    {canEdit && (
                        <Button type="button" onClick={() => void save()} disabled={saving || !dirty}>
                            {saving ? <Loader2 className="animate-spin" /> : <Save />} {dirty ? 'Salvar' : 'Salvo'}
                        </Button>
                    )}
                </div>
                <div className="space-y-1">
                    <label htmlFor="service-flow-guidance" className={FIELD_LABEL}>Orientação geral para o assistente</label>
                    <Textarea id="service-flow-guidance" rows={2} value={flow.guidance} maxLength={SERVICE_FLOW_LIMITS.flowGuidance} disabled={disabled}
                        onChange={(event) => updateFlow({ guidance: event.target.value })} />
                </div>
                {flow.enabled && !context.assistantReady && (
                    <p className="ds-type-label text-warning-readable">O assistente ainda não tem a chave de IA. O fluxo começa a valer quando a conexão estiver pronta.</p>
                )}
                {!canEdit && <p className="ds-type-label text-muted-foreground">Só administradores mudam os fluxos.</p>}
                {issues.length > 0 && (
                    <details className="rounded-[var(--radius-control)] border border-warning/40 bg-warning/5 p-3">
                        <summary className="cursor-pointer ds-type-body font-semibold text-foreground">
                            <AlertTriangle aria-hidden="true" className="mr-1 inline size-4 text-warning-readable" />{issues.length} {issues.length === 1 ? 'ponto a revisar' : 'pontos a revisar'}
                        </summary>
                        <ul className="mt-2 list-disc space-y-1 pl-5 ds-type-label text-foreground">
                            {issues.map((issue, index) => <li key={index}>{issue.message}</li>)}
                        </ul>
                    </details>
                )}
            </section>

            <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]">
                <section aria-label="Desenho do fluxo" className="rounded-[var(--radius-panel)] border border-border bg-card p-4">
                    {flow.steps.length ? (
                        <ol aria-label={`Etapas de ${flow.name}`}>
                            {flow.steps.map((item, index) => (
                                <StepCard key={item.id} flow={flow} step={item} index={index} selected={item.id === selected} stages={context.stages} disabled={disabled}
                                    issues={issues.filter((issue) => issue.stepId === item.id).length} onSelect={() => select(item.id)} onMove={(delta) => moveStep(item.id, delta)} />
                            ))}
                        </ol>
                    ) : <p className="ds-type-body text-muted-foreground">Nenhuma etapa ainda. Adicione a primeira abaixo.</p>}
                    {canEdit && flow.steps.length < SERVICE_FLOW_LIMITS.steps && (
                        <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-border pt-3">
                            <label htmlFor="service-flow-new-kind" className="ds-type-body text-foreground">Nova etapa</label>
                            <select id="service-flow-new-kind" className={SELECT_CLASS.replace('w-full', 'w-auto max-w-full')} value={newKind} disabled={disabled} onChange={(event) => setNewKind(event.target.value as ServiceFlowStepKind)}>
                                {SERVICE_FLOW_STEP_KINDS.map((kind) => <option key={kind} value={kind}>{SERVICE_FLOW_STEP_KIND_LABELS[kind].name}</option>)}
                            </select>
                            <Button type="button" variant="outline" size="sm" disabled={disabled} onClick={addStep}><Plus /> Adicionar</Button>
                        </div>
                    )}
                </section>
                <div ref={panel} className="scroll-mt-4 lg:sticky lg:top-4">
                    <section aria-label="Etapa escolhida" className="rounded-[var(--radius-panel)] border border-border bg-card p-4">
                        {step ? (
                            <>
                                <h2 className="mb-3 flex items-center gap-2 ds-type-section-title font-semibold text-foreground">
                                    <CheckCircle2 aria-hidden="true" className="size-5 text-primary" />{step.title}
                                </h2>
                                <StepPanel flow={flow} step={step} context={context} disabled={disabled}
                                    onChange={(patch) => updateStep(step.id, patch)} onKindChange={(kind) => changeKind(step.id, kind)} onRemove={() => removeStep(step.id)} />
                            </>
                        ) : <p className="ds-type-body text-muted-foreground">Escolha uma etapa no desenho para editar.</p>}
                    </section>
                </div>
            </div>
        </div>
    );
}
