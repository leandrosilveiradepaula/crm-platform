'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useWorkspaceLayout } from '@/components/providers/WorkspaceLayoutProvider';
import { ArrowRight, Kanban, Loader2, Play, RotateCcw, Save } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { Textarea } from '@/components/ui/textarea';
import { ThemeSelect } from '@/components/ui/theme/ThemeComponents';
import { runLeadInactivityRule, saveLeadFunnelSettings } from '@/app/(dashboard)/settings/actions';
import { usePermissions } from '@/hooks/usePermissions';
import {
    LEAD_CONTACT_MODELS,
    LEAD_CONTACT_MODEL_LABELS,
    LEAD_FUNNEL_PRESETS,
    LEAD_INACTIVITY_DAY_OPTIONS,
    LEAD_RETURN_MONTH_OPTIONS,
    DEFAULT_LEAD_RETURN_MONTHS,
    LEAD_FUNNEL_PRESET_DEFINITIONS,
    LEAD_STAGE_LABEL_MAX_LENGTH,
    LEAD_LOSS_REASON_OTHER,
    LEAD_REASON_LIMITS,
    sanitizeLeadFunnelSettings,
    type LeadContactModel,
    type LeadFunnelPresetId,
    type StoredLeadFunnelSettings,
} from '@/config/lead-funnel';

/** Settings → Funil: Kanban columns of the Leads screen. */
export function LeadFunnelSettings({ initial }: { initial: StoredLeadFunnelSettings }) {
    const router = useRouter();
    const { can } = usePermissions();
    const canEdit = can('settings:configure_pipeline');
    // A clinic sees only its journey: the sales model, the B2B choice and the
    // rules edited in Fluxos stay out of this screen (their values are kept).
    const clinic = useWorkspaceLayout() === 'care' && initial.preset === 'psychology_clinic';
    const [preset, setPreset] = useState<LeadFunnelPresetId>(initial.preset);
    const [labels, setLabels] = useState<Record<string, string>>(initial.labels);
    const [contactModel, setContactModel] = useState<LeadContactModel>(
        initial.contactModel || LEAD_FUNNEL_PRESET_DEFINITIONS[initial.preset].contactModel
    );
    const [saving, setSaving] = useState(false);
    // "No answer" rule: '' = off.
    const [inactivityDays, setInactivityDays] = useState<string>(initial.inactivityDays ? String(initial.inactivityDays) : '');
    const [running, setRunning] = useState(false);
    // "Quem pode voltar": '0' = off; absent = default months.
    const [returnMonths, setReturnMonths] = useState<string>(String(initial.returnMonths ?? DEFAULT_LEAD_RETURN_MONTHS));

    // Reason lists, one per line; empty = the model's own list.
    const [lossText, setLossText] = useState<string>((initial.lossReasons ?? []).filter((item) => item !== LEAD_LOSS_REASON_OTHER).join('\n'));
    const [endText, setEndText] = useState<string>((initial.endReasons ?? []).filter((item) => item !== LEAD_LOSS_REASON_OTHER).join('\n'));

    const definition = LEAD_FUNNEL_PRESET_DEFINITIONS[preset];
    const lines = (value: string) => value.split('\n').map((item) => item.trim()).filter(Boolean);
    const customized = useMemo(() => sanitizeLeadFunnelSettings({ preset, labels }).labels, [preset, labels]);

    const handleSave = async () => {
        setSaving(true);
        try {
            const result = await saveLeadFunnelSettings({ preset, labels, contactModel, inactivityDays: inactivityDays ? Number(inactivityDays) : null, returnMonths: Number(returnMonths), lossReasons: lines(lossText), endReasons: lines(endText) });
            if (result.success) {
                toast.success(clinic ? 'Jornada salva.' : 'Funil de leads atualizado!');
                router.refresh();
            } else {
                toast.error('Erro ao salvar: ' + result.error);
            }
        } catch {
            toast.error('Você não tem permissão para alterar o funil de leads.');
        } finally {
            setSaving(false);
        }
    };

    const handleRunRule = async () => {
        setRunning(true);
        try {
            const result = await runLeadInactivityRule();
            if (result.success) {
                toast.success(result.moved === 0 ? 'Nenhum lead estava sem resposta há tempo suficiente.'
                    : result.moved === 1 ? '1 lead saiu da jornada por falta de resposta.' : `${result.moved} leads saíram da jornada por falta de resposta.`);
                router.refresh();
            } else {
                toast.error(result.error);
            }
        } catch {
            toast.error('Você não tem permissão para aplicar a regra.');
        } finally {
            setRunning(false);
        }
    };

    const exitStage = definition.stages.find((stage) => stage.kind === 'lost');
    const exitLabel = exitStage ? (labels[exitStage.key] || exitStage.label) : 'a saída';

    return (
        <div className="space-y-6" data-qa-region="settings-lead-funnel">
            <div className="flex items-center gap-3">
                <div className="p-2.5 bg-primary/10 rounded-[var(--radius-panel)]">
                    <Kanban className="h-5 w-5 text-primary" />
                </div>
                <div>
                    <h3 className="text-section-title font-black text-foreground tracking-tight">{clinic ? 'Etapas da jornada' : 'Funil de Leads'}</h3>
                    <p className="text-metadata-ui text-muted-foreground font-medium">
                        {clinic ? 'Os nomes das colunas da Jornada e os motivos de saída. Mudar um nome não apaga ninguém.' : 'Colunas do quadro de Leads. Trocar o modelo só muda os nomes e as etapas do meio; nenhum lead é apagado.'}
                    </p>
                </div>
            </div>

            {clinic ? (
                <div className="flex justify-end">
                    <Button type="button" variant="outline" disabled={!canEdit || Object.keys(customized).length === 0} onClick={() => setLabels({})}>
                        <RotateCcw className="h-4 w-4 mr-2" />
                        Voltar aos nomes padrão
                    </Button>
                </div>
            ) : (<>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-2">
                    <Label htmlFor="lead-funnel-preset" className="text-muted-foreground text-metadata-ui font-black tracking-normal">Modelo de funil</Label>
                    <ThemeSelect
                        id="lead-funnel-preset"
                        value={preset}
                        disabled={!canEdit}
                        onChange={(e) => {
                            const next = e.target.value as LeadFunnelPresetId;
                            setPreset(next);
                            setContactModel(LEAD_FUNNEL_PRESET_DEFINITIONS[next].contactModel);
                        }}
                    >
                        {LEAD_FUNNEL_PRESETS.map((id) => (
                            <option key={id} value={id}>{LEAD_FUNNEL_PRESET_DEFINITIONS[id].name}</option>
                        ))}
                    </ThemeSelect>
                    <p className="text-metadata-ui text-muted-foreground">{definition.description}</p>
                </div>
                <div className="flex items-end justify-start md:justify-end">
                    <Button
                        type="button"
                        variant="outline"
                        disabled={!canEdit || Object.keys(customized).length === 0}
                        onClick={() => setLabels({})}
                    >
                        <RotateCcw className="h-4 w-4 mr-2" />
                        Restaurar nomes do modelo
                    </Button>
                </div>
            </div>

            <div className="space-y-2 md:max-w-xl">
                <Label htmlFor="lead-contact-model" className="text-muted-foreground text-metadata-ui font-black tracking-normal">Quem são os leads</Label>
                <ThemeSelect
                    id="lead-contact-model"
                    value={contactModel}
                    disabled={!canEdit}
                    onChange={(e) => setContactModel(e.target.value as LeadContactModel)}
                >
                    {LEAD_CONTACT_MODELS.map((id) => (
                        <option key={id} value={id}>{LEAD_CONTACT_MODEL_LABELS[id]}</option>
                    ))}
                </ThemeSelect>
                <p className="text-metadata-ui text-muted-foreground">Define os campos obrigatórios do cadastro de lead.</p>
            </div>
            </>)}

            <Separator className="bg-border/50" />
            <ol className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {definition.stages.map((stage, index) => {
                    const id = `lead-stage-label-${index}`;
                    return (
                        <li key={stage.key} className="space-y-2">
                            <Label htmlFor={id} className="text-muted-foreground text-metadata-ui font-black tracking-normal">
                                {index + 1}. {stage.label}
                                {customized[stage.key] ? <span className="ml-2 text-primary">(personalizado)</span> : null}
                            </Label>
                            <Input
                                id={id}
                                value={labels[stage.key] ?? ''}
                                placeholder={stage.label}
                                maxLength={LEAD_STAGE_LABEL_MAX_LENGTH}
                                disabled={!canEdit}
                                onChange={(e) => setLabels({ ...labels, [stage.key]: e.target.value })}
                                className="h-[38px] bg-surface-raised border-border focus:bg-background rounded-[var(--radius-panel)] text-body-ui"
                            />
                            <p className="text-metadata-ui text-muted-foreground">{stage.description}</p>
                        </li>
                    );
                })}
            </ol>

            <Separator className="bg-border/50" />
            {clinic ? (
                <p className="flex flex-wrap items-center gap-x-2 gap-y-1 rounded-[var(--radius-control)] border border-border bg-surface-subtle p-3 ds-type-body text-foreground">
                    &quot;Contato sem resposta&quot; e &quot;Quem pode voltar&quot; mudam em Fluxos.
                    <Link href="/fluxos?aba=automaticos" className="inline-flex items-center gap-1 font-semibold text-primary hover:underline">Abrir Fluxos automáticos <ArrowRight className="h-4 w-4" aria-hidden="true" /></Link>
                </p>
            ) : (<>
            <div className="space-y-2 md:max-w-xl">
                <Label htmlFor="lead-inactivity-days" className="text-muted-foreground text-metadata-ui font-black tracking-normal">Tirar da jornada quem não responde</Label>
                <ThemeSelect
                    id="lead-inactivity-days"
                    value={inactivityDays}
                    disabled={!canEdit}
                    onChange={(e) => setInactivityDays(e.target.value)}
                    aria-describedby="lead-inactivity-help"
                >
                    <option value="">Desligado</option>
                    {LEAD_INACTIVITY_DAY_OPTIONS.map((days) => (
                        <option key={days} value={String(days)}>Depois de {days} dias sem resposta</option>
                    ))}
                </ThemeSelect>
                <p id="lead-inactivity-help" className="text-metadata-ui text-muted-foreground">
                    Vale para quem ainda está nas etapas de chegada, antes de agendar. Se a equipe ou o assistente escreveu por último e o contato não respondeu nesse prazo, o lead vai para {exitLabel} com o motivo &quot;Sem resposta&quot;. Se a pessoa voltar a escrever, volta para o início. Leads sem conversa no WhatsApp não são movidos.
                </p>
                <Button type="button" variant="outline" size="sm" onClick={handleRunRule} disabled={running || !canEdit || !initial.inactivityDays}>
                    {running ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Play className="h-4 w-4 mr-2" />}
                    Aplicar a regra agora
                </Button>
            </div>

            {definition.stages.some((stage) => stage.kind === 'closed') && (
                <div className="space-y-2 md:max-w-xl">
                    <Label htmlFor="lead-return-months" className="text-muted-foreground text-metadata-ui font-black tracking-normal">Quem pode voltar</Label>
                    <ThemeSelect
                        id="lead-return-months"
                        value={returnMonths}
                        disabled={!canEdit}
                        onChange={(e) => setReturnMonths(e.target.value)}
                        aria-describedby="lead-return-help"
                    >
                        <option value="0">Desligado</option>
                        {LEAD_RETURN_MONTH_OPTIONS.map((months) => (
                            <option key={months} value={String(months)}>{months} {months === 1 ? 'mês' : 'meses'} depois da alta</option>
                        ))}
                    </ThemeSelect>
                    <p id="lead-return-help" className="text-metadata-ui text-muted-foreground">
                        A tela Hoje lista quem está em {(() => { const closed = definition.stages.find((stage) => stage.kind === 'closed'); return closed ? labels[closed.key]?.trim() || closed.label : ''; })()} há esse tempo e quem está em uma etapa de reativação, para a equipe convidar de volta. Quem já tem horário marcado não aparece.
                    </p>
                </div>
            )}
            </>)}

            <Separator className="bg-border/50" />
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-2">
                    <Label htmlFor="lead-loss-reasons" className="text-muted-foreground text-metadata-ui font-black tracking-normal">Motivos de {exitLabel}</Label>
                    <Textarea id="lead-loss-reasons" rows={8} value={lossText} disabled={!canEdit} aria-describedby="lead-loss-reasons-help"
                        placeholder={definition.lossReasons.filter((item) => item !== LEAD_LOSS_REASON_OTHER).join('\n')}
                        onChange={(e) => setLossText(e.target.value)} />
                    <p id="lead-loss-reasons-help" className="text-metadata-ui text-muted-foreground">
                        Um motivo por linha, até {LEAD_REASON_LIMITS.items}. &quot;{LEAD_LOSS_REASON_OTHER}&quot; entra sempre no fim. Em branco, vale a lista padrão (em cinza). Para a regra de quem não responde, inclua &quot;Sem resposta&quot;.
                    </p>
                </div>
                {definition.stages.some((stage) => stage.kind === 'closed') && (
                    <div className="space-y-2">
                        <Label htmlFor="lead-end-reasons" className="text-muted-foreground text-metadata-ui font-black tracking-normal">Motivos de encerramento</Label>
                        <Textarea id="lead-end-reasons" rows={8} value={endText} disabled={!canEdit} aria-describedby="lead-end-reasons-help"
                            placeholder={(definition.endReasons ?? []).filter((item) => item !== LEAD_LOSS_REASON_OTHER).join('\n')}
                            onChange={(e) => setEndText(e.target.value)} />
                        <p id="lead-end-reasons-help" className="text-metadata-ui text-muted-foreground">
                            Pedidos quando o acompanhamento termina. Um por linha; em branco, vale a lista do modelo.
                        </p>
                    </div>
                )}
            </div>

            <div className="flex justify-end pt-2">
                <Button onClick={handleSave} disabled={saving || !canEdit} size="lg">
                    {saving ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Save className="h-4 w-4 mr-2" />}
                    {clinic ? 'Salvar jornada' : 'Salvar Funil de Leads'}
                </Button>
            </div>
        </div>
    );
}
