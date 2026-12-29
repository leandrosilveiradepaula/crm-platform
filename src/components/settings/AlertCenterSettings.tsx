'use client';

import { useEffect, useState } from 'react';
import { Bell, Loader2, Save } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { getAlertCenterSettings, saveAlertCenterSettings } from '@/app/(dashboard)/settings/alert-center-actions';
import { ALERT_KIND_CONFIG, type AlertKind } from '@/config/alerts';
import { ALERT_CENTER_LIMITS, escalationMinutesFor, type AlertCenterSettings as Settings } from '@/config/alert-center';

const KINDS = Object.keys(ALERT_KIND_CONFIG) as AlertKind[];

/**
 * Configurações → Alertas no celular → Central de alertas: the quiet period, how long each alert may wait before the
 * manager and the administrator also get it, and how long handled alerts are kept.
 */
export function AlertCenterSettings({ canManage }: { canManage: boolean }) {
    const [settings, setSettings] = useState<Settings | null>(null);
    const [failed, setFailed] = useState(false);
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        if (!canManage) return;
        let alive = true;
        getAlertCenterSettings().then((value) => { if (alive) setSettings(value); }).catch(() => { if (alive) setFailed(true); });
        return () => { alive = false; };
    }, [canManage]);

    if (!canManage) return null;
    if (!settings) {
        return (
            <p role="status" className="rounded-[var(--radius-control)] border border-border bg-surface-subtle p-3 text-metadata-ui text-muted-foreground">
                {failed ? 'Não foi possível carregar a central de alertas.' : 'Carregando a central de alertas...'}
            </p>
        );
    }

    const set = (patch: Partial<Settings>) => setSettings({ ...settings, ...patch });
    const setMinutes = (kind: AlertKind, value: string) => {
        const next = { ...settings.escalationMinutes };
        if (value === '') delete next[kind]; else next[kind] = Number(value);
        set({ escalationMinutes: next });
    };

    const save = async () => {
        setSaving(true);
        const result = await saveAlertCenterSettings(settings).catch(() => ({ success: false as const, error: 'Não foi possível salvar.' }));
        setSaving(false);
        if (!result.success) { toast.error(result.error); return; }
        setSettings(result.value);
        toast.success('Central de alertas salva.');
    };

    const { min, max } = ALERT_CENTER_LIMITS.escalationMinutes;
    return (
        <section aria-labelledby="alert-center-title" className="space-y-5 rounded-[var(--radius-panel)] border border-border bg-surface-raised p-4" data-qa-region="alert-center-settings">
            <div className="flex flex-wrap items-start gap-3">
                <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary"><Bell className="h-4 w-4" /></span>
                <div className="min-w-0 flex-1">
                    <h3 id="alert-center-title" className="ds-type-body font-semibold text-foreground">Central de alertas</h3>
                    <p className="text-metadata-ui text-muted-foreground">
                        O sino do sistema e os avisos no celular de toda a equipe: conversas esperando, pagamentos, faltas, envios que falharam e risco do paciente.
                        Cada pessoa liga o celular pelo sino, no botão Alertas no celular.
                    </p>
                </div>
            </div>

            <div className="space-y-3 border-t border-border pt-4">
                <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0">
                        <Label htmlFor="alert-quiet" className="ds-type-body font-medium text-foreground">Horário de silêncio</Label>
                        <p className="text-metadata-ui text-muted-foreground">Nesse período os avisos esperam e chegam juntos no começo do dia. Alertas de risco sempre passam.</p>
                    </div>
                    <Switch id="alert-quiet" checked={settings.quietEnabled} onCheckedChange={(value) => set({ quietEnabled: value })} />
                </div>
                {settings.quietEnabled && (
                    <div className="flex flex-wrap items-end gap-3">
                        <div className="space-y-1">
                            <Label htmlFor="alert-quiet-from" className="text-muted-foreground text-metadata-ui font-semibold">Começa às</Label>
                            <Input id="alert-quiet-from" type="time" value={settings.quietFrom} className="h-11 w-32" onChange={(event) => event.target.value && set({ quietFrom: event.target.value })} />
                        </div>
                        <div className="space-y-1">
                            <Label htmlFor="alert-quiet-to" className="text-muted-foreground text-metadata-ui font-semibold">Termina às</Label>
                            <Input id="alert-quiet-to" type="time" value={settings.quietTo} className="h-11 w-32" onChange={(event) => event.target.value && set({ quietTo: event.target.value })} />
                        </div>
                    </div>
                )}
            </div>

            <fieldset className="space-y-3 border-t border-border pt-4">
                <legend className="ds-type-body font-semibold text-foreground">Prazo até avisar a gerência</legend>
                <p className="text-metadata-ui text-muted-foreground">
                    Se ninguém der baixa no alerta neste prazo (em minutos), o Gerente e o Administrador também passam a receber. Deixe em branco para usar o padrão.
                </p>
                <ul className="space-y-2">
                    {KINDS.map((kind) => (
                        <li key={kind} className="flex items-center justify-between gap-3">
                            <Label htmlFor={`alert-minutes-${kind}`} className="min-w-0 ds-type-body text-foreground">{ALERT_KIND_CONFIG[kind].title}</Label>
                            <Input id={`alert-minutes-${kind}`} type="number" inputMode="numeric" min={min} max={max} className="h-11 w-28 shrink-0"
                                placeholder={String(escalationMinutesFor(kind, { ...settings, escalationMinutes: {} }))}
                                value={settings.escalationMinutes[kind] ?? ''} onChange={(event) => setMinutes(kind, event.target.value)} />
                        </li>
                    ))}
                </ul>
            </fieldset>

            <div className="space-y-1 border-t border-border pt-4">
                <Label htmlFor="alert-retention" className="ds-type-body font-medium text-foreground">Guardar alertas tratados por (dias)</Label>
                <p className="text-metadata-ui text-muted-foreground">Depois disso eles são apagados. De {ALERT_CENTER_LIMITS.retentionDays.min} a {ALERT_CENTER_LIMITS.retentionDays.max} dias.</p>
                <Input id="alert-retention" type="number" inputMode="numeric" min={ALERT_CENTER_LIMITS.retentionDays.min} max={ALERT_CENTER_LIMITS.retentionDays.max}
                    className="h-11 w-28" value={settings.retentionDays} onChange={(event) => set({ retentionDays: Number(event.target.value) })} />
            </div>

            <Button type="button" onClick={save} disabled={saving} className="h-11">
                {saving ? <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" /> : <Save aria-hidden="true" className="h-4 w-4" />} Salvar central de alertas
            </Button>
        </section>
    );
}
