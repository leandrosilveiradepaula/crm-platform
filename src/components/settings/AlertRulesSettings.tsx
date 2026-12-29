'use client';

import { useCallback, useEffect, useState } from 'react';
import { BellRing, Loader2, Pencil, Plus, Save, Trash2, Eye } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { ThemeSelect } from '@/components/ui/theme/ThemeComponents';
import { deleteAlertRule, listAlertRules, previewAlertRule, saveAlertRule } from '@/app/(dashboard)/settings/alert-rule-actions';
import type { AlertSeverity } from '@/config/alerts';
import {
    ALERT_RULE_AUDIENCE, ALERT_RULE_AUDIENCE_LABELS, ALERT_RULE_ESCALATION, ALERT_RULE_LIMIT, ALERT_RULE_RAISE_CAP, ALERT_RULE_SEVERITY_LABELS,
    ALERT_RULE_TRIGGERS, ALERT_RULE_TRIGGER_KEYS, alertRuleAudienceText, alertRuleSentence, alertRuleToInput, emptyAlertRuleInput, minutesText, windowDefault,
    type AlertRule, type AlertRuleInput, type AlertRuleTrigger, type AlertRuleTriggerConfig,
} from '@/config/alert-rules';

export type RulePreview = { state: 'idle' } | { state: 'loading' } | { state: 'done'; count: number } | { state: 'error'; message: string };

const fieldLabel = 'text-muted-foreground text-metadata-ui font-semibold';

/** The rules the clinic already made, each in its own words. */
export function AlertRuleList({ rules, busyId, onEdit, onToggle, onDelete }: {
    rules: AlertRule[];
    busyId: string | null;
    onEdit: (rule: AlertRule) => void;
    onToggle: (rule: AlertRule, enabled: boolean) => void;
    onDelete: (rule: AlertRule) => void;
}) {
    if (rules.length === 0) {
        return (
            <p className="rounded-[var(--radius-control)] border border-dashed border-border bg-surface-subtle p-3 text-metadata-ui text-muted-foreground">
                Nenhuma regra ainda. Crie uma para ser avisado de situações como paciente que falta várias vezes seguidas, ou que some por um tempo.
            </p>
        );
    }
    return (
        <ul className="space-y-2" aria-label="Regras de alerta">
            {rules.map((rule) => (
                <li key={rule.id} className="flex flex-wrap items-center gap-3 rounded-[var(--radius-control)] border border-border bg-surface-subtle p-3">
                    <div className="min-w-0 flex-1">
                        <p className="ds-type-body font-medium text-foreground">{alertRuleSentence(rule.kind, rule.threshold, rule.windowDays)}</p>
                        <p className="text-metadata-ui text-muted-foreground">
                            Avisa {alertRuleAudienceText(rule.audience)} · {ALERT_RULE_SEVERITY_LABELS[rule.severity].split(' (')[0]} · gerência em {minutesText(rule.escalateMinutes)}
                            {rule.enabled ? '' : ' · desligada'}
                        </p>
                    </div>
                    <Switch aria-label={`${rule.enabled ? 'Desligar' : 'Ligar'}: ${alertRuleSentence(rule.kind, rule.threshold, rule.windowDays)}`} checked={rule.enabled}
                        disabled={busyId === rule.id} onCheckedChange={(value) => onToggle(rule, value)} />
                    <Button type="button" variant="outline" className="h-11" onClick={() => onEdit(rule)} disabled={busyId === rule.id}>
                        <Pencil aria-hidden="true" className="h-4 w-4" /> Editar
                    </Button>
                    <Button type="button" variant="ghost" className="h-11 text-destructive" onClick={() => onDelete(rule)} disabled={busyId === rule.id}
                        aria-label={`Excluir: ${alertRuleSentence(rule.kind, rule.threshold, rule.windowDays)}`}>
                        <Trash2 aria-hidden="true" className="h-4 w-4" /> Excluir
                    </Button>
                </li>
            ))}
        </ul>
    );
}

export function previewText(kind: AlertRuleTrigger, preview: RulePreview): string {
    if (preview.state === 'loading') return 'Calculando...';
    if (preview.state === 'error') return preview.message;
    if (preview.state !== 'done') return '';
    const count = preview.count;
    const nouns = kind === 'receipt_waiting' ? { none: 'Hoje nenhum comprovante seria avisado.', one: 'comprovante seria avisado', many: 'comprovantes seriam avisados' }
        : kind === 'conversation_unanswered' ? { none: 'Hoje nenhuma conversa seria avisada.', one: 'conversa seria avisada', many: 'conversas seriam avisadas' }
        : { none: 'Hoje ninguém seria avisado.', one: 'paciente seria avisado', many: 'pacientes seriam avisados' };
    if (count === 0) return nouns.none;
    const base = `${count} ${count === 1 ? nouns.one : nouns.many} hoje.`;
    return count > ALERT_RULE_RAISE_CAP ? `${base} O sistema abre até ${ALERT_RULE_RAISE_CAP} alertas por vez; o restante entra nas próximas verificações.` : base;
}

/** Create or change one rule: what to watch, the number, who is told and how urgent it is. */
export function AlertRuleForm({ value, preview, saving, onChange, onPreview, onSave, onCancel }: {
    value: AlertRuleInput;
    preview: RulePreview;
    saving: boolean;
    onChange: (value: AlertRuleInput) => void;
    onPreview: () => void;
    onSave: () => void;
    onCancel: () => void;
}) {
    const trigger = ALERT_RULE_TRIGGERS[value.kind] as AlertRuleTriggerConfig;
    const period = trigger.window;
    const toggleRole = (role: string, checked: boolean) => onChange({
        ...value, audience: checked ? [...new Set([...value.audience, role])] : value.audience.filter((item) => item !== role),
    });
    return (
        <form className="space-y-4 rounded-[var(--radius-control)] border border-border bg-surface-raised p-4" aria-label={value.id ? 'Editar regra' : 'Nova regra'}
            onSubmit={(event) => { event.preventDefault(); onSave(); }}>
            <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1">
                    <Label htmlFor="rule-kind" className={fieldLabel}>O que observar</Label>
                    <ThemeSelect id="rule-kind" value={value.kind} className="h-11 w-full"
                        onChange={(event) => { const kind = event.target.value as AlertRuleTrigger; onChange({ ...value, kind, threshold: ALERT_RULE_TRIGGERS[kind].default, windowDays: windowDefault(kind) }); }}>
                        {ALERT_RULE_TRIGGER_KEYS.map((key) => <option key={key} value={key}>{ALERT_RULE_TRIGGERS[key].label}</option>)}
                    </ThemeSelect>
                </div>
                <div className="space-y-1">
                    <Label htmlFor="rule-threshold" className={fieldLabel}>Quantos ({trigger.unit}), de {trigger.min} a {trigger.max}</Label>
                    <Input id="rule-threshold" type="number" inputMode="numeric" min={trigger.min} max={trigger.max} className="h-11" value={Number.isFinite(value.threshold) ? value.threshold : ''}
                        onChange={(event) => onChange({ ...value, threshold: event.target.value === '' ? NaN : Number(event.target.value) })} />
                </div>
            </div>

            {period && (
                <div className="space-y-1 sm:max-w-xs">
                    <Label htmlFor="rule-window" className={fieldLabel}>Em quantos dias, de {period.min} a {period.max}</Label>
                    <Input id="rule-window" type="number" inputMode="numeric" min={period.min} max={period.max} className="h-11" value={value.windowDays !== null && Number.isFinite(value.windowDays) ? value.windowDays : ''}
                        onChange={(event) => onChange({ ...value, windowDays: event.target.value === '' ? NaN : Number(event.target.value) })} />
                </div>
            )}

            <p className="ds-type-body text-foreground" aria-live="polite">
                {alertRuleSentence(value.kind, Number.isFinite(value.threshold) ? value.threshold : trigger.default, period ? (Number.isFinite(value.windowDays) ? value.windowDays : period.default) : null)}.
            </p>

            <fieldset className="space-y-2">
                <legend className={fieldLabel}>Quem recebe o alerta</legend>
                <div className="flex flex-wrap gap-x-5 gap-y-2">
                    {ALERT_RULE_AUDIENCE.map((role) => (
                        <label key={role} className="flex min-h-11 items-center gap-2 ds-type-body text-foreground">
                            <Checkbox checked={value.audience.includes(role)} onCheckedChange={(checked) => toggleRole(role, checked === true)} aria-label={ALERT_RULE_AUDIENCE_LABELS[role]} />
                            {ALERT_RULE_AUDIENCE_LABELS[role]}
                        </label>
                    ))}
                </div>
            </fieldset>

            <div className="grid gap-4 sm:grid-cols-2">
                <div className="space-y-1">
                    <Label htmlFor="rule-severity" className={fieldLabel}>Urgência</Label>
                    <ThemeSelect id="rule-severity" value={value.severity} className="h-11 w-full" onChange={(event) => onChange({ ...value, severity: event.target.value as AlertSeverity })}>
                        {(Object.keys(ALERT_RULE_SEVERITY_LABELS) as AlertSeverity[]).map((key) => <option key={key} value={key}>{ALERT_RULE_SEVERITY_LABELS[key]}</option>)}
                    </ThemeSelect>
                </div>
                <div className="space-y-1">
                    <Label htmlFor="rule-escalate" className={fieldLabel}>Avisar a gerência se ninguém tratar, em minutos ({ALERT_RULE_ESCALATION.min} a {ALERT_RULE_ESCALATION.max})</Label>
                    <Input id="rule-escalate" type="number" inputMode="numeric" min={ALERT_RULE_ESCALATION.min} max={ALERT_RULE_ESCALATION.max} className="h-11" value={Number.isFinite(value.escalateMinutes) ? value.escalateMinutes : ''}
                        onChange={(event) => onChange({ ...value, escalateMinutes: event.target.value === '' ? NaN : Number(event.target.value) })} />
                </div>
            </div>

            <div className="flex items-center gap-3">
                <Switch id="rule-enabled" checked={value.enabled} onCheckedChange={(enabled) => onChange({ ...value, enabled })} />
                <Label htmlFor="rule-enabled" className="ds-type-body text-foreground">Regra ligada</Label>
            </div>

            <div className="space-y-2 rounded-[var(--radius-control)] bg-surface-subtle p-3">
                <Button type="button" variant="outline" className="h-11" onClick={onPreview} disabled={preview.state === 'loading'}>
                    {preview.state === 'loading' ? <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" /> : <Eye aria-hidden="true" className="h-4 w-4" />} Ver quantos seriam avisados hoje
                </Button>
                <p role="status" className="text-metadata-ui text-muted-foreground">{previewText(value.kind, preview) || 'Veja antes de ligar: só mostra o número, nenhum nome.'}</p>
            </div>

            <p className="text-metadata-ui text-muted-foreground">
                O texto do alerta é sempre o mesmo para cada tipo, sem valores, mensagens ou diagnóstico. O nome do paciente aparece como você definiu nos alertas da agenda.
            </p>

            <div className="flex flex-wrap gap-2">
                <Button type="submit" className="h-11" disabled={saving}>
                    {saving ? <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" /> : <Save aria-hidden="true" className="h-4 w-4" />} Salvar regra
                </Button>
                <Button type="button" variant="ghost" className="h-11" onClick={onCancel} disabled={saving}>Cancelar</Button>
            </div>
        </form>
    );
}

/**
 * Configurações → Alertas → Regras de alerta: the Administrador picks what the clinic wants to be told about, from a
 * closed list. The server checks every value again; nothing here is trusted.
 */
export function AlertRulesSettings({ canManage }: { canManage: boolean }) {
    const [rules, setRules] = useState<AlertRule[] | null>(null);
    const [failed, setFailed] = useState(false);
    const [form, setForm] = useState<AlertRuleInput | null>(null);
    const [preview, setPreview] = useState<RulePreview>({ state: 'idle' });
    const [saving, setSaving] = useState(false);
    const [busyId, setBusyId] = useState<string | null>(null);

    const load = useCallback(async () => {
        try { setRules(await listAlertRules()); setFailed(false); } catch { setFailed(true); }
    }, []);
    useEffect(() => {
        if (!canManage) return;
        let alive = true;
        listAlertRules().then((value) => { if (alive) setRules(value); }).catch(() => { if (alive) setFailed(true); });
        return () => { alive = false; };
    }, [canManage]);

    if (!canManage) return null;
    if (!rules) {
        return (
            <p role="status" className="rounded-[var(--radius-control)] border border-border bg-surface-subtle p-3 text-metadata-ui text-muted-foreground">
                {failed ? 'Não foi possível carregar as regras de alerta.' : 'Carregando as regras de alerta...'}
            </p>
        );
    }

    const change = (value: AlertRuleInput) => { setForm(value); setPreview({ state: 'idle' }); };
    const atLimit = rules.length >= ALERT_RULE_LIMIT;

    const runPreview = async () => {
        if (!form) return;
        setPreview({ state: 'loading' });
        const result = await previewAlertRule(form).catch(() => ({ success: false as const, error: 'Não foi possível calcular agora. Tente de novo.' }));
        setPreview(result.success ? { state: 'done', count: result.count } : { state: 'error', message: result.error });
    };

    const save = async () => {
        if (!form) return;
        setSaving(true);
        const result = await saveAlertRule(form).catch(() => ({ success: false as const, error: 'Não foi possível salvar a regra.' }));
        setSaving(false);
        if (!result.success) { toast.error(result.error); return; }
        toast.success('Regra salva.');
        setForm(null); setPreview({ state: 'idle' });
        await load();
    };

    const toggle = async (rule: AlertRule, enabled: boolean) => {
        setBusyId(rule.id);
        const result = await saveAlertRule({ ...alertRuleToInput(rule), enabled }).catch(() => ({ success: false as const, error: 'Não foi possível salvar a regra.' }));
        setBusyId(null);
        if (!result.success) { toast.error(result.error); return; }
        await load();
    };

    const remove = async (rule: AlertRule) => {
        if (!window.confirm(`Excluir a regra "${alertRuleSentence(rule.kind, rule.threshold, rule.windowDays)}"? Os alertas abertos dela somem.`)) return;
        setBusyId(rule.id);
        const result = await deleteAlertRule(rule.id).catch(() => ({ success: false as const, error: 'Não foi possível excluir a regra.' }));
        setBusyId(null);
        if (!result.success) { toast.error(result.error); return; }
        toast.success('Regra excluída.');
        await load();
    };

    return (
        <section aria-labelledby="alert-rules-title" className="space-y-4 rounded-[var(--radius-panel)] border border-border bg-surface-raised p-4" data-qa-region="alert-rules-settings">
            <div className="flex flex-wrap items-start gap-3">
                <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary"><BellRing className="h-4 w-4" /></span>
                <div className="min-w-0 flex-1">
                    <h3 id="alert-rules-title" className="ds-type-body font-semibold text-foreground">Regras de alerta</h3>
                    <p className="text-metadata-ui text-muted-foreground">
                        Escolha do que a clínica quer ser avisada e quem recebe: o aviso chega no sino e no celular, como os outros alertas. Um aviso por situação; quando alguém trata, ele não volta.
                    </p>
                </div>
                <Button type="button" className="h-11" disabled={atLimit || form !== null} onClick={() => { setForm(emptyAlertRuleInput()); setPreview({ state: 'idle' }); }}>
                    <Plus aria-hidden="true" className="h-4 w-4" /> Nova regra
                </Button>
            </div>
            {atLimit && <p className="text-metadata-ui text-muted-foreground">Limite de {ALERT_RULE_LIMIT} regras. Exclua uma para criar outra.</p>}

            {form && <AlertRuleForm value={form} preview={preview} saving={saving} onChange={change} onPreview={runPreview} onSave={save} onCancel={() => { setForm(null); setPreview({ state: 'idle' }); }} />}

            <AlertRuleList rules={rules} busyId={busyId} onEdit={(rule) => { setForm(alertRuleToInput(rule)); setPreview({ state: 'idle' }); }} onToggle={toggle} onDelete={remove} />
        </section>
    );
}
