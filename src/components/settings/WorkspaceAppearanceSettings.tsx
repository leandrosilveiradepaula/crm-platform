'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Check, LayoutPanelLeft, Loader2, Save } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { saveWorkspaceSettings } from '@/app/(dashboard)/settings/actions';
import {
    BRAND_COLORS, BRAND_COLOR_OPTIONS, DEFAULT_BRAND_COLOR, WORKSPACE_LAYOUTS, WORKSPACE_LAYOUT_LABELS,
    type BrandColor, type Workspace, type WorkspaceLayout,
} from '@/config/workspace';

/**
 * Organization-wide shell: which menu and home screen everyone gets, and the
 * brand color. Only administrators save; the server checks it again.
 */
export function WorkspaceAppearanceSettings({ initial, canManage }: { initial: Workspace; canManage: boolean }) {
    const router = useRouter();
    const [layout, setLayout] = useState<WorkspaceLayout>(initial.layout);
    const [color, setColor] = useState<BrandColor>(initial.color);
    const [receptionMenu, setReceptionMenu] = useState(initial.receptionMenu);
    const [saving, setSaving] = useState(false);
    const changed = layout !== initial.layout || color !== initial.color || receptionMenu !== initial.receptionMenu || !initial.layoutChosen;

    const save = async () => {
        setSaving(true);
        const result = await saveWorkspaceSettings({ layout, color, receptionMenu });
        setSaving(false);
        if (!result.success) {
            toast.error(result.error);
            return;
        }
        if (color === DEFAULT_BRAND_COLOR) document.documentElement.removeAttribute('data-brand-color');
        else document.documentElement.setAttribute('data-brand-color', color);
        toast.success('Aparência salva para toda a organização.');
        router.refresh();
    };

    return (
        <Card data-qa-region="workspace-appearance">
            <CardHeader>
                <CardTitle className="flex items-center gap-2">
                    <LayoutPanelLeft className="h-5 w-5 text-primary" aria-hidden="true" />
                    Menu e cor do sistema
                </CardTitle>
                <CardDescription>Vale para todas as pessoas da organização. O nome que aparece no menu vem da aba Geral.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-6">
                <fieldset className="space-y-2" disabled={!canManage}>
                    <legend className="mb-2 ds-type-body font-semibold text-foreground">Modelo do menu</legend>
                    <div className="grid gap-3 md:grid-cols-2">
                        {WORKSPACE_LAYOUTS.map((value) => (
                            <label key={value} className={cn('flex cursor-pointer gap-3 rounded-[var(--radius-panel)] border p-4 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring',
                                layout === value ? 'border-primary bg-primary/5' : 'border-border hover:border-primary/40')}>
                                <input type="radio" name="workspace-layout" value={value} checked={layout === value} onChange={() => setLayout(value)} className="mt-1 accent-[var(--primary)]" />
                                <span>
                                    <span className="block ds-type-body font-semibold text-foreground">{WORKSPACE_LAYOUT_LABELS[value].name}</span>
                                    <span className="block ds-type-label text-muted-foreground">{WORKSPACE_LAYOUT_LABELS[value].description}</span>
                                </span>
                            </label>
                        ))}
                    </div>
                    {!initial.layoutChosen && <p className="ds-type-label text-muted-foreground">Ainda não escolhido: o sistema usa {WORKSPACE_LAYOUT_LABELS[initial.layout].name} pelo funil de leads.</p>}
                </fieldset>

                {layout === 'care' && (
                    <label className="flex cursor-pointer gap-3 rounded-[var(--radius-panel)] border border-border p-4 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring">
                        <input type="checkbox" data-qa-control="reception-menu" checked={receptionMenu} disabled={!canManage}
                            onChange={(event) => setReceptionMenu(event.target.checked)} className="mt-1 size-4 accent-[var(--primary)]" />
                        <span>
                            <span className="block ds-type-body font-semibold text-foreground">Menu simples para a recepção</span>
                            <span className="block ds-type-label text-muted-foreground">
                                Quem tem o perfil Recepção vê só Hoje, Conversas, Agenda, Tarefas e Chat da equipe. Administradores e gestores continuam vendo o menu completo. A busca (Ctrl+K) continua achando todas as telas e nenhuma permissão muda.
                            </span>
                        </span>
                    </label>
                )}

                <fieldset disabled={!canManage}>
                    <legend className="mb-2 ds-type-body font-semibold text-foreground">Cor</legend>
                    <div className="flex flex-wrap gap-2">
                        {BRAND_COLORS.map((value) => (
                            <label key={value} className={cn('flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1.5 ds-type-body has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring',
                                color === value ? 'border-foreground font-semibold' : 'border-border')}>
                                <input type="radio" name="workspace-color" value={value} checked={color === value} onChange={() => setColor(value)} className="sr-only" />
                                <span className="flex size-4 items-center justify-center rounded-full" style={{ backgroundColor: BRAND_COLOR_OPTIONS[value].swatch }} aria-hidden="true">
                                    {color === value && <Check className="size-3 text-white" />}
                                </span>
                                {BRAND_COLOR_OPTIONS[value].name}
                            </label>
                        ))}
                    </div>
                </fieldset>

                {canManage ? (
                    <div className="flex justify-end">
                        <Button onClick={save} disabled={saving || !changed}>
                            {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
                            Salvar aparência
                        </Button>
                    </div>
                ) : (
                    <p role="note" className="ds-type-label text-muted-foreground">Só administradores mudam o menu e a cor.</p>
                )}
            </CardContent>
        </Card>
    );
}
