'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Kanban, Loader2, RotateCcw, Save } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { ThemeSelect } from '@/components/ui/theme/ThemeComponents';
import { saveLeadFunnelSettings } from '@/app/(dashboard)/settings/actions';
import { usePermissions } from '@/hooks/usePermissions';
import {
    LEAD_CONTACT_MODELS,
    LEAD_CONTACT_MODEL_LABELS,
    LEAD_FUNNEL_PRESETS,
    LEAD_FUNNEL_PRESET_DEFINITIONS,
    LEAD_STAGE_LABEL_MAX_LENGTH,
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
    const [preset, setPreset] = useState<LeadFunnelPresetId>(initial.preset);
    const [labels, setLabels] = useState<Record<string, string>>(initial.labels);
    const [contactModel, setContactModel] = useState<LeadContactModel>(
        initial.contactModel || LEAD_FUNNEL_PRESET_DEFINITIONS[initial.preset].contactModel
    );
    const [saving, setSaving] = useState(false);

    const definition = LEAD_FUNNEL_PRESET_DEFINITIONS[preset];
    const customized = useMemo(() => sanitizeLeadFunnelSettings({ preset, labels }).labels, [preset, labels]);

    const handleSave = async () => {
        setSaving(true);
        try {
            const result = await saveLeadFunnelSettings({ preset, labels, contactModel });
            if (result.success) {
                toast.success('Funil de leads atualizado!');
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

    return (
        <div className="space-y-6" data-qa-region="settings-lead-funnel">
            <div className="flex items-center gap-3">
                <div className="p-2.5 bg-primary/10 rounded-[var(--radius-panel)]">
                    <Kanban className="h-5 w-5 text-primary" />
                </div>
                <div>
                    <h3 className="text-section-title font-black text-foreground tracking-tight">Funil de Leads</h3>
                    <p className="text-metadata-ui text-muted-foreground font-medium">
                        Colunas do quadro de Leads. Trocar o modelo só muda os nomes e as etapas do meio; nenhum lead é apagado.
                    </p>
                </div>
            </div>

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

            <div className="flex justify-end pt-2">
                <Button onClick={handleSave} disabled={saving || !canEdit} size="lg">
                    {saving ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Save className="h-4 w-4 mr-2" />}
                    Salvar Funil de Leads
                </Button>
            </div>
        </div>
    );
}
