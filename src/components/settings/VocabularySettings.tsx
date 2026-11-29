'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { BookText, Loader2, RotateCcw, Save } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Separator } from '@/components/ui/separator';
import { ThemeSelect } from '@/components/ui/theme/ThemeComponents';
import { saveVocabularySettings } from '@/app/(dashboard)/settings/actions';
import { usePermissions } from '@/hooks/usePermissions';
import {
    VOCABULARY_PRESETS,
    VOCABULARY_PRESET_DEFINITIONS,
    VOCABULARY_TERM_GROUPS,
    VOCABULARY_TERM_LABELS,
    VOCABULARY_TERM_MAX_LENGTH,
    sanitizeVocabularySettings,
    type VocabularyPresetId,
    type VocabularyTermKey,
} from '@/config/vocabulary';

type StoredVocabulary = ReturnType<typeof sanitizeVocabularySettings>;


export function VocabularySettings({ initial }: { initial: StoredVocabulary }) {
    const router = useRouter();
    const { can } = usePermissions();
    const canEdit = can('settings:manage_organization');
    const [preset, setPreset] = useState<VocabularyPresetId>(initial.preset);
    const [overrides, setOverrides] = useState<Partial<Record<VocabularyTermKey, string>>>(initial.overrides);
    const [saving, setSaving] = useState(false);

    const presetTerms = VOCABULARY_PRESET_DEFINITIONS[preset].terms;
    const customized = useMemo(() => sanitizeVocabularySettings({ preset, overrides }).overrides, [preset, overrides]);

    const handleSave = async () => {
        setSaving(true);
        try {
            const result = await saveVocabularySettings({ preset, overrides });
            if (result.success) {
                toast.success('Vocabulário atualizado!');
                router.refresh();
            } else {
                toast.error('Erro ao salvar: ' + result.error);
            }
        } catch {
            toast.error('Você não tem permissão para alterar o vocabulário.');
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className="space-y-6" data-qa-region="settings-vocabulary">
            <div className="flex items-center gap-3 mb-4">
                <div className="p-2.5 bg-primary/10 rounded-[var(--radius-panel)]">
                    <BookText className="h-5 w-5 text-primary" />
                </div>
                <div>
                    <h3 className="text-section-title font-black text-foreground tracking-tight">Vocabulário do Negócio</h3>
                    <p className="text-metadata-ui text-muted-foreground font-medium">
                        Escolha os termos que o CRM e as propostas usam para o que sua empresa vende. Os dados já cadastrados não mudam.
                    </p>
                </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-2">
                    <Label htmlFor="vocabulary-preset" className="text-muted-foreground text-metadata-ui font-black tracking-normal">Modelo de vocabulário</Label>
                    <ThemeSelect
                        id="vocabulary-preset"
                        value={preset}
                        disabled={!canEdit}
                        onChange={(e) => setPreset(e.target.value as VocabularyPresetId)}
                    >
                        {VOCABULARY_PRESETS.map((id) => (
                            <option key={id} value={id}>{VOCABULARY_PRESET_DEFINITIONS[id].name}</option>
                        ))}
                    </ThemeSelect>
                    <p className="text-metadata-ui text-muted-foreground">{VOCABULARY_PRESET_DEFINITIONS[preset].description}</p>
                </div>
                <div className="flex items-end justify-start md:justify-end">
                    <Button
                        type="button"
                        variant="outline"
                        disabled={!canEdit || Object.keys(customized).length === 0}
                        onClick={() => setOverrides({})}
                    >
                        <RotateCcw className="h-4 w-4 mr-2" />
                        Restaurar termos do modelo
                    </Button>
                </div>
            </div>

            {VOCABULARY_TERM_GROUPS.map((group) => (
                <div key={group.title} className="space-y-4">
                    <Separator className="bg-border/50" />
                    <h4 className="text-body-ui font-black text-foreground">{group.title}</h4>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                        {group.keys.map((key) => {
                            const id = `vocabulary-${key}`;
                            return (
                                <div key={key} className="space-y-2">
                                    <Label htmlFor={id} className="text-muted-foreground text-metadata-ui font-black tracking-normal">
                                        {VOCABULARY_TERM_LABELS[key]}
                                        {customized[key] ? <span className="ml-2 text-primary">(personalizado)</span> : null}
                                    </Label>
                                    <Input
                                        id={id}
                                        value={overrides[key] ?? ''}
                                        placeholder={presetTerms[key]}
                                        maxLength={VOCABULARY_TERM_MAX_LENGTH}
                                        disabled={!canEdit}
                                        onChange={(e) => setOverrides({ ...overrides, [key]: e.target.value })}
                                        className="h-[38px] bg-surface-raised border-border focus:bg-background rounded-[var(--radius-panel)] text-body-ui"
                                    />
                                </div>
                            );
                        })}
                    </div>
                </div>
            ))}

            <div className="flex justify-end pt-4">
                <Button onClick={handleSave} disabled={saving || !canEdit} size="lg">
                    {saving ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Save className="h-4 w-4 mr-2" />}
                    Salvar Vocabulário
                </Button>
            </div>
        </div>
    );
}
