'use client';

import { useEffect, useState } from 'react';
import { BellRing, Copy, Loader2, Save } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { ThemeSelect } from '@/components/ui/theme/ThemeComponents';
import { createAgendaAlertTrigger, getAgendaAlertSettings, saveAgendaAlertSettings, type AgendaAlertSettingsView } from '@/app/(dashboard)/settings/agenda-alert-actions';
import {
    AGENDA_ALERT_CHECK_MINUTES, AGENDA_ALERT_HORIZON_DAYS, AGENDA_ALERT_KIND_HINTS, AGENDA_ALERT_KIND_LABELS, AGENDA_ALERT_KINDS, AGENDA_ALERT_LIMITS,
    AGENDA_ALERT_PLACEHOLDERS, AGENDA_ALERT_REMINDER_MINUTES, CRON_JOB_STOP_SQL, DEFAULT_AGENDA_ALERT_TEMPLATES, PATIENT_NAME_MODE_LABELS, REMINDER_LABEL,
    changeAlert, type AgendaAlertKind, type AgendaAlertSettings as Settings, type PatientNameMode,
} from '@/config/agenda-alerts';

const labelClass = 'text-muted-foreground text-metadata-ui font-semibold tracking-normal';
const sectionClass = 'space-y-3 border-t border-border pt-4';

function sample(settings: Settings, kind: AgendaAlertKind) {
    // An example at 16h in Brasília, two days from now (round hours read better than "11h07").
    const day = Math.floor(Date.now() / 86_400_000) * 86_400_000;
    const start = new Date(day + 2 * 86_400_000 + 19 * 3_600_000).toISOString();
    const item = { key: 'x', professionalId: 'p', start, patient: 'Maria Souza', service: 'Psicoterapia', unit: 'Zona Sul' };
    if (kind === 'reminder' || kind === 'dailySummary') {
        const template = settings.templates[kind];
        const values: Record<string, string> = { paciente: 'Maria', hora: '16h', minutos: '30', servico: 'Psicoterapia', unidade: '(Zona Sul)', quantidade: '6 sessões', primeira: '8h', dia: 'hoje' };
        const fill = (value: string) => value.replace(/\{([a-z_]+)\}/g, (match, key: string) => values[key] ?? match);
        return { title: fill(template.title), body: fill(template.body) };
    }
    const change = kind === 'moved'
        ? { kind, item, before: { ...item, start: new Date(day + 86_400_000 + 19 * 3_600_000).toISOString() } } as const
        : { kind, item } as const;
    return changeAlert(settings, change, 'America/Sao_Paulo', Date.now());
}

/**
 * Configurações → Alertas: which phone alerts the professionals can get,
 * what they say, how much of the patient's name shows on the lock screen,
 * and the frequent check of the agenda.
 */
export function AgendaAlertSettings({ canManage }: { canManage: boolean }) {
    const [view, setView] = useState<AgendaAlertSettingsView | null>(null);
    const [settings, setSettings] = useState<Settings | null>(null);
    const [failed, setFailed] = useState(false);
    const [saving, setSaving] = useState(false);
    const [every, setEvery] = useState(10);
    const [sql, setSql] = useState<string | null>(null);
    const [creating, setCreating] = useState(false);

    useEffect(() => {
        if (!canManage) return;
        let alive = true;
        getAgendaAlertSettings()
            .then((value) => { if (alive) { setView(value); setSettings(value.settings); } })
            .catch(() => { if (alive) setFailed(true); });
        return () => { alive = false; };
    }, [canManage]);

    if (!canManage) {
        return <p className="rounded-[var(--radius-control)] border border-border bg-surface-subtle p-3 text-metadata-ui text-muted-foreground">Só administradores configuram os alertas no celular.</p>;
    }
    if (!settings || !view) {
        return (
            <p role="status" className="rounded-[var(--radius-control)] border border-border bg-surface-subtle p-3 text-metadata-ui text-muted-foreground">
                {failed ? 'Não foi possível carregar os alertas.' : 'Carregando os alertas...'}
            </p>
        );
    }

    const set = (patch: Partial<Settings>) => setSettings({ ...settings, ...patch });
    const setTemplate = (kind: AgendaAlertKind, patch: Partial<Settings['templates'][AgendaAlertKind]>) =>
        set({ templates: { ...settings.templates, [kind]: { ...settings.templates[kind], ...patch } } });

    const save = async () => {
        setSaving(true);
        const result = await saveAgendaAlertSettings(settings).catch(() => ({ success: false as const, error: 'Não foi possível salvar os alertas.' }));
        setSaving(false);
        if (!result.success) { toast.error(result.error); return; }
        setSettings(result.value);
        toast.success('Alertas salvos.');
    };

    const createTrigger = async () => {
        setCreating(true);
        const result = await createAgendaAlertTrigger(every).catch(() => ({ success: false as const, error: 'Não foi possível criar o código.' }));
        setCreating(false);
        if (!result.success) { toast.error(result.error); return; }
        setSql(result.sql);
        setView({ ...view, trigger: { ...view.trigger, hasToken: true } });
    };

    const copy = async (value: string) => {
        await navigator.clipboard.writeText(value).then(() => toast.success('Copiado.'), () => toast.error('Não foi possível copiar. Selecione e copie.'));
    };

    return (
        <section aria-labelledby="agenda-alerts-title" className="space-y-5 rounded-[var(--radius-panel)] border border-border bg-surface-raised p-4" data-qa-region="agenda-alert-settings">
            <div className="flex flex-wrap items-start gap-3">
                <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary"><BellRing className="h-4 w-4" /></span>
                <div className="min-w-0 flex-1">
                    <h3 id="agenda-alerts-title" className="ds-type-body font-semibold text-foreground">Alertas da agenda no celular</h3>
                    <p className="text-metadata-ui text-muted-foreground">
                        O profissional instala o CRM na tela do celular (Android ou iPhone, sem loja de aplicativos) e recebe avisos da própria agenda.
                        Cada um liga em Minha agenda, no botão Alertas no celular, e escolhe o que quer receber.
                    </p>
                </div>
            </div>

            {!view.ready && (
                <p className="rounded-[var(--radius-control)] border border-warning/40 bg-warning-subtle p-3 text-metadata-ui text-warning-readable">
                    O servidor ainda não consegue enviar alertas: falta a chave de criptografia (CRM_SECRETS_KEY) na hospedagem.
                </p>
            )}

            <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                    <Label htmlFor="alerts-enabled" className="ds-type-body font-medium text-foreground">Oferecer alertas no celular</Label>
                    <p id="alerts-enabled-hint" className="text-metadata-ui text-muted-foreground">Desligado, nenhum alerta sai e o botão some da Minha agenda.</p>
                </div>
                <Switch id="alerts-enabled" checked={settings.enabled} onCheckedChange={(enabled) => set({ enabled })} aria-describedby="alerts-enabled-hint" />
            </div>

            <fieldset className={sectionClass}>
                <legend className="ds-type-body font-medium text-foreground">Quais alertas a clínica oferece</legend>
                {AGENDA_ALERT_KINDS.map((kind) => (
                    <div key={kind} className="flex items-start justify-between gap-4">
                        <div className="min-w-0">
                            <Label htmlFor={`alerts-kind-${kind}`} className="ds-type-body font-medium text-foreground">{AGENDA_ALERT_KIND_LABELS[kind]}</Label>
                            <p id={`alerts-kind-${kind}-hint`} className="text-metadata-ui text-muted-foreground">{AGENDA_ALERT_KIND_HINTS[kind]}</p>
                        </div>
                        <Switch id={`alerts-kind-${kind}`} checked={settings.kinds[kind]} aria-describedby={`alerts-kind-${kind}-hint`}
                            onCheckedChange={(value) => set({ kinds: { ...settings.kinds, [kind]: value } })} />
                    </div>
                ))}
            </fieldset>

            <fieldset className={sectionClass}>
                <legend className="ds-type-body font-medium text-foreground">Regras</legend>
                <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-1">
                        <Label htmlFor="alerts-reminder" className={labelClass}>Lembrete padrão (cada um pode mudar)</Label>
                        <ThemeSelect id="alerts-reminder" value={String(settings.defaultReminderMinutes)} className="h-10 w-full"
                            onChange={(event) => set({ defaultReminderMinutes: Number(event.target.value) })}>
                            {AGENDA_ALERT_REMINDER_MINUTES.map((minutes) => <option key={minutes} value={minutes}>{REMINDER_LABEL(minutes)}</option>)}
                        </ThemeSelect>
                    </div>
                    <div className="space-y-1">
                        <Label htmlFor="alerts-summary" className={labelClass}>Resumo do dia a partir das</Label>
                        <ThemeSelect id="alerts-summary" value={String(settings.summaryHour)} className="h-10 w-full"
                            onChange={(event) => set({ summaryHour: Number(event.target.value) })}>
                            {[5, 6, 7, 8, 9, 10, 11, 12].map((hour) => <option key={hour} value={hour}>{hour}h</option>)}
                        </ThemeSelect>
                    </div>
                    <div className="space-y-1">
                        <Label htmlFor="alerts-name" className={labelClass}>Nome do paciente no alerta</Label>
                        <ThemeSelect id="alerts-name" value={settings.patientName} className="h-10 w-full" aria-describedby="alerts-name-hint"
                            onChange={(event) => set({ patientName: event.target.value as PatientNameMode })}>
                            {(Object.keys(PATIENT_NAME_MODE_LABELS) as PatientNameMode[]).map((mode) => <option key={mode} value={mode}>{PATIENT_NAME_MODE_LABELS[mode]}</option>)}
                        </ThemeSelect>
                        <p id="alerts-name-hint" className="text-metadata-ui text-muted-foreground">O alerta aparece na tela bloqueada do celular.</p>
                    </div>
                    <div className="space-y-1">
                        <Label htmlFor="alerts-horizon" className={labelClass}>Avisar mudanças até</Label>
                        <ThemeSelect id="alerts-horizon" value={String(settings.horizonDays)} className="h-10 w-full"
                            onChange={(event) => set({ horizonDays: Number(event.target.value) })}>
                            {AGENDA_ALERT_HORIZON_DAYS.map((days) => <option key={days} value={days}>{days} dias à frente</option>)}
                        </ThemeSelect>
                    </div>
                </div>
            </fieldset>

            <fieldset className={sectionClass}>
                <legend className="ds-type-body font-medium text-foreground">Textos dos alertas</legend>
                {AGENDA_ALERT_KINDS.map((kind) => {
                    const preview = sample(settings, kind);
                    return (
                        <div key={kind} className="space-y-2 rounded-[var(--radius-control)] border border-border p-3">
                            <p className="ds-type-body font-medium text-foreground">{AGENDA_ALERT_KIND_LABELS[kind]}</p>
                            <div className="grid gap-2 sm:grid-cols-[1fr_2fr]">
                                <div className="space-y-1">
                                    <Label htmlFor={`alerts-title-${kind}`} className={labelClass}>Título</Label>
                                    <Input id={`alerts-title-${kind}`} value={settings.templates[kind].title} maxLength={AGENDA_ALERT_LIMITS.title}
                                        placeholder={DEFAULT_AGENDA_ALERT_TEMPLATES[kind].title} onChange={(event) => setTemplate(kind, { title: event.target.value })} />
                                </div>
                                <div className="space-y-1">
                                    <Label htmlFor={`alerts-body-${kind}`} className={labelClass}>Texto</Label>
                                    <Textarea id={`alerts-body-${kind}`} rows={2} value={settings.templates[kind].body} maxLength={AGENDA_ALERT_LIMITS.body}
                                        placeholder={DEFAULT_AGENDA_ALERT_TEMPLATES[kind].body} onChange={(event) => setTemplate(kind, { body: event.target.value })} />
                                </div>
                            </div>
                            <p className="text-metadata-ui text-muted-foreground">Pode usar: {AGENDA_ALERT_PLACEHOLDERS[kind].join(' ')}</p>
                            <div className="rounded-[var(--radius-control)] bg-surface-subtle p-2" aria-label={`Exemplo: ${AGENDA_ALERT_KIND_LABELS[kind]}`}>
                                <p className="text-metadata-ui font-semibold text-foreground">{preview.title}</p>
                                <p className="text-metadata-ui text-muted-foreground">{preview.body}</p>
                            </div>
                        </div>
                    );
                })}
            </fieldset>

            <div className="flex justify-end">
                <Button type="button" onClick={save} disabled={saving}>
                    {saving ? <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" /> : <Save aria-hidden="true" className="h-4 w-4" />} Salvar alertas
                </Button>
            </div>

            <fieldset className={sectionClass}>
                <legend className="ds-type-body font-medium text-foreground">Conferir a agenda com frequência</legend>
                <p className="text-metadata-ui text-muted-foreground">
                    Mudanças feitas pelo CRM avisam na hora. As do Clínica Total, os lembretes antes da sessão e o resumo do dia dependem de o CRM conferir a agenda.
                    Sem o passo abaixo, ele confere quando alguém abre Hoje, Agenda ou Minha agenda e uma vez por dia às 9h.
                    Para conferir sozinho a cada poucos minutos (grátis), gere o SQL e rode uma vez no Supabase, em SQL Editor.
                </p>
                {view.trigger.lastCheck && (
                    <p className="text-metadata-ui text-muted-foreground">Última conferência: {new Date(view.trigger.lastCheck).toLocaleString('pt-BR')}.</p>
                )}
                <div className="flex flex-wrap items-end gap-2">
                    <div className="space-y-1">
                        <Label htmlFor="alerts-every" className={labelClass}>Conferir a cada</Label>
                        <ThemeSelect id="alerts-every" value={String(every)} className="h-10" onChange={(event) => setEvery(Number(event.target.value))}>
                            {AGENDA_ALERT_CHECK_MINUTES.map((minutes) => <option key={minutes} value={minutes}>{minutes} minutos</option>)}
                        </ThemeSelect>
                    </div>
                    <Button type="button" variant="outline" onClick={createTrigger} disabled={creating}>
                        {creating && <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" />} {view.trigger.hasToken ? 'Gerar SQL novo' : 'Gerar SQL'}
                    </Button>
                </div>
                {view.trigger.hasToken && !sql && (
                    <p className="text-metadata-ui text-muted-foreground">Já existe um código. Gerar de novo troca o código: rode o SQL novo para continuar funcionando.</p>
                )}
                {sql && (
                    <div className="space-y-2">
                        <Label htmlFor="alerts-sql" className={labelClass}>Cole no Supabase, SQL Editor, e clique em Run (aparece só agora)</Label>
                        <Textarea id="alerts-sql" readOnly rows={10} value={sql} className="font-mono text-metadata-ui" />
                        <Button type="button" variant="outline" onClick={() => copy(sql)}><Copy aria-hidden="true" className="h-4 w-4" /> Copiar SQL</Button>
                    </div>
                )}
                <details className="text-metadata-ui text-muted-foreground">
                    <summary className="cursor-pointer">Como parar a conferência frequente</summary>
                    <pre className="mt-2 overflow-x-auto rounded-[var(--radius-control)] bg-surface-subtle p-2 font-mono">{CRON_JOB_STOP_SQL}</pre>
                </details>
            </fieldset>
        </section>
    );
}
