'use client';

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { activatePaymentPolicies, getPaymentPolicies, previewPaymentPolicyConversion, savePaymentPolicy } from '@/app/(dashboard)/settings/payment-policy-actions';
import type { PaymentPolicy, PaymentPolicyInput } from '@/services/PaymentPolicyService';
import { isChargedAutomatically, PLAN_LIMITS, PLAN_TRIGGER_LABELS, PLAN_TRIGGERS, PLAN_UNIT_LABELS, PLAN_UNITS, planRuleError, planSummary, shapePlanRule, WEEKDAY_LABELS, type PlanScope, type PlanTrigger, type PlanUnit } from '@/config/payment-plan';

type State = Awaited<ReturnType<typeof getPaymentPolicies>>;
const names: Record<string, string> = { monthly: 'Mensal', after_session: 'Após a sessão', booking: 'No agendamento', unmatched: 'Sem correspondência' };
const selectClass = 'focus-ring h-9 w-full rounded-[var(--radius-control)] border border-border bg-background px-2 ds-type-body text-foreground';
const blank = (): PaymentPolicyInput => ({ id: null, name: '', trigger_kind: 'periodic', scope: 'all_open', interval_count: 1, interval_unit: 'months', weekday: null, monthly_day: 5, due_offset_days: 0, active: true });
const numberValue = (value: number | null) => value === null || Number.isNaN(value) ? '' : value;

export function WeeklyDaySelect({ value, onChange }: { value: number | null; onChange: (day: number) => void }) {
    return <select id="policy-weekday" className={selectClass} value={value ?? 1} onChange={(event) => onChange(Number(event.target.value))}>{WEEKDAY_LABELS.map((day, i) => <option key={day} value={i + 1}>{day}</option>)}</select>;
}

/** The rule of a plan. `locked` keeps when, what and how often of a plan that already has patients. */
export function PlanFields({ value, locked, onChange }: { value: PaymentPolicyInput; locked: boolean; onChange: (next: PaymentPolicyInput) => void }) {
    const periodic = value.trigger_kind === 'periodic';
    const change = (patch: Partial<PaymentPolicyInput>) => {
        const next = { ...value, ...patch };
        onChange({ ...next, ...shapePlanRule(next) });
    };
    return <>
        <Label htmlFor="policy-trigger">Quando cobrar</Label>
        <select id="policy-trigger" className={selectClass} disabled={locked} value={value.trigger_kind} onChange={(e) => {
            const trigger = e.target.value as PlanTrigger;
            change({ trigger_kind: trigger, scope: trigger === 'booking' ? 'triggering_appointment' : 'all_open', interval_count: trigger === 'periodic' ? 1 : null, interval_unit: trigger === 'periodic' ? 'months' : null, monthly_day: 5 });
        }}>{PLAN_TRIGGERS.map((trigger) => <option key={trigger} value={trigger}>{PLAN_TRIGGER_LABELS[trigger]}</option>)}</select>
        {periodic && <>
            <Label htmlFor="policy-interval">A cada</Label>
            <div className="flex gap-2">
                <Input id="policy-interval" type="number" min={1} max={PLAN_LIMITS.interval} disabled={locked} value={numberValue(value.interval_count)} onChange={(e) => change({ interval_count: e.target.value === '' ? null : Number(e.target.value) })} />
                <select aria-label="Unidade do intervalo" className={selectClass} disabled={locked} value={value.interval_unit ?? 'months'} onChange={(e) => change({ interval_unit: e.target.value as PlanUnit, monthly_day: value.monthly_day ?? 5 })}>
                    {PLAN_UNITS.map((unit) => <option key={unit} value={unit}>{PLAN_UNIT_LABELS[unit][1]}</option>)}
                </select>
            </div>
        </>}
        {value.interval_unit === 'weeks' && <><Label htmlFor="policy-weekday">Dia da semana</Label><WeeklyDaySelect value={value.weekday} onChange={(weekday) => change({ weekday })} /></>}
        {value.interval_unit === 'months' && <><Label htmlFor="policy-day">Dia do mês</Label><Input id="policy-day" type="number" min={1} max={31} value={numberValue(value.monthly_day)} onChange={(e) => change({ monthly_day: e.target.value === '' ? null : Number(e.target.value) })} /><p className="ds-type-label text-muted-foreground">Em mês mais curto, vale o último dia.</p></>}
        <Label htmlFor="policy-scope">O que cobrar</Label>
        <select id="policy-scope" className={selectClass} disabled={locked || periodic} value={value.scope} onChange={(e) => change({ scope: e.target.value as PlanScope })}>
            <option value="all_open">Todas as consultas em aberto</option>
            {!periodic && <option value="triggering_appointment">Só a consulta que disparou</option>}
        </select>
        <Label htmlFor="policy-due">Vencimento (dias depois da cobrança)</Label>
        <Input id="policy-due" type="number" min={0} max={PLAN_LIMITS.dueOffsetDays} value={numberValue(value.due_offset_days)} onChange={(e) => change({ due_offset_days: e.target.value === '' ? Number.NaN : Number(e.target.value) })} />
        <p className="ds-type-label text-muted-foreground">0 vence no mesmo dia.</p>
        {!isChargedAutomatically(value) && <p className="ds-type-label text-muted-foreground">Por enquanto, a tela Cobranças só gera cobranças do plano a cada 1 mês com vencimento no mesmo dia.</p>}
    </>;
}

export function PaymentPolicies({ onActivationChange }: { onActivationChange: (active: boolean) => void }) {
    const [state, setState] = useState<State | null>(null);
    const [preview, setPreview] = useState<Awaited<ReturnType<typeof previewPaymentPolicyConversion>> | null>(null);
    const [editing, setEditing] = useState<PaymentPolicyInput | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    const [dayConfirmed, setDayConfirmed] = useState(false);
    const original = state?.policies.find((policy) => policy.id === editing?.id);
    const patientCount = state?.counts.find((row) => row.policy_id === editing?.id)?.patient_count ?? 0;
    const dayChanged = Boolean(original && editing && patientCount > 0
        && (original.monthly_day !== editing.monthly_day || original.weekday !== editing.weekday || original.due_offset_days !== editing.due_offset_days));
    async function reload() {
        const next = await getPaymentPolicies(); setState(next); onActivationChange(next.active);
    }
    useEffect(() => { let alive = true; getPaymentPolicies().then((next) => { if (alive) { setState(next); onActivationChange(next.active); } }).catch(() => { if (alive) setError('Não foi possível carregar os planos.'); }); return () => { alive = false; }; }, [onActivationChange]);
    async function run(action: () => Promise<void>) {
        setBusy(true); setError('');
        try { await action(); } catch (e) { setError(e instanceof Error ? e.message : 'Não foi possível concluir.'); } finally { setBusy(false); }
    }
    async function save(value: PaymentPolicyInput) {
        await run(async () => {
            const invalid = planRuleError(value);
            if (invalid) throw new Error(invalid);
            if (dayChanged && !dayConfirmed) throw new Error('Confirme a mudança do dia ou do vencimento para os pacientes vinculados.');
            await savePaymentPolicy({ ...value, confirmedCount: dayChanged ? patientCount : null }); await reload(); setEditing(null); setDayConfirmed(false); toast.success('Plano salvo.'); });
    }
    return <section className="space-y-3" aria-labelledby="policies-title">
        <h5 id="policies-title" className="ds-type-body font-semibold">Planos de pagamento</h5>
        {error && <p role="alert" className="text-warning-readable">{error}</p>}
        {!state && !error && <p role="status">Carregando…</p>}
        {state && !state.active && <>
            <p className="ds-type-label text-muted-foreground">Confira como os pacientes serão convertidos antes de ativar. O texto atual será preservado.</p>
            {!preview ? <Button type="button" variant="outline" disabled={busy} onClick={() => void run(async () => setPreview(await previewPaymentPolicyConversion()))}>Conferir conversão</Button>
                : <div className="space-y-2 rounded-[var(--radius-control)] border border-border bg-surface-subtle p-3">
                    <h6 className="font-semibold">Conferir conversão</h6>
                    <ul>{preview.map((row, index) => <li key={`${row.policy_key}-${index}`}>{row.previous_method?.trim() || 'Sem texto'} → {names[row.policy_key]}: {row.patient_count}</li>)}</ul>
                    <p>{preview.filter((row) => row.policy_key !== 'unmatched').reduce((sum, row) => sum + Number(row.patient_count), 0)} com plano · {preview.filter((row) => row.policy_key === 'unmatched').reduce((sum, row) => sum + Number(row.patient_count), 0)} sem plano / {preview.reduce((sum, row) => sum + Number(row.patient_count), 0)} no total</p>
                    <p className="ds-type-label text-muted-foreground">Pacientes sem correspondência ficarão sem plano e não receberão cobrança mensal; o pagamento antecipado continua disponível.</p>
                    <Button type="button" disabled={busy} onClick={() => void run(async () => { await activatePaymentPolicies(Object.fromEntries(['after_session', 'monthly', 'booking', 'unmatched'].map((key) => [key, preview.filter((row) => row.policy_key === key).reduce((sum, row) => sum + Number(row.patient_count), 0)]))); await reload(); setPreview(null); })}>Ativar planos</Button>
                    <Button type="button" variant="outline" disabled={busy} onClick={() => void run(async () => setPreview(await previewPaymentPolicyConversion()))}>Atualizar conferência</Button>
                    <Button type="button" variant="outline" onClick={() => setPreview(null)}>Agora não</Button>
                </div>}
        </>}
        {state?.active && <>
            <ul className="space-y-2">{state.policies.map((policy: PaymentPolicy) => {
                const count = state.counts.find((row) => row.policy_id === policy.id)?.patient_count ?? 0;
                return <li key={policy.id} className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-control)] border border-border p-3">
                    <span><strong>{policy.name}</strong> · {planSummary(policy)} · {count} pacientes · {policy.active ? 'Ativo' : 'Inativo'}</span>
                    <span className="flex flex-wrap gap-2"><Button type="button" variant="outline" size="sm" onClick={() => { setDayConfirmed(false); setEditing(policy); }}>Editar</Button>
                        {policy.active ? <Button type="button" variant="outline" size="sm" disabled={busy || count > 0} title={count ? `${count} pacientes usam este plano` : undefined} onClick={() => void save({ ...policy, active: false })}>Desativar</Button> : <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void save({ ...policy, active: true })}>Reativar</Button>}</span>
                </li>;
            })}</ul>
            <Button type="button" variant="outline" onClick={() => { setDayConfirmed(false); setEditing(blank()); }}>Novo plano</Button>
        </>}
        <Dialog open={Boolean(editing)} onOpenChange={(open) => { if (!open) setEditing(null); }}>
        {editing && <DialogContent className="max-h-[90vh] overflow-y-auto">
            <DialogTitle>{editing.id ? 'Editar plano' : 'Novo plano'}</DialogTitle>
            <DialogDescription>Defina quando cobrar, o que cobrar e quando vence.</DialogDescription>
            {error && <p role="alert" className="text-warning-readable">{error}</p>}
            <Label htmlFor="policy-name">Nome</Label><Input id="policy-name" maxLength={60} value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
            <PlanFields value={editing} locked={patientCount > 0} onChange={(next) => { setDayConfirmed(false); setEditing(next); }} />
            {dayChanged && <label><input type="checkbox" checked={dayConfirmed} onChange={(e) => setDayConfirmed(e.target.checked)} /> Confirmo a alteração do dia ou do vencimento para {patientCount} pacientes vinculados.</label>}
            <div className="flex flex-wrap gap-2"><Button type="button" disabled={busy || !editing.name.trim()} onClick={() => void save(editing)}>Salvar</Button><Button type="button" variant="outline" onClick={() => setEditing(null)}>Cancelar</Button></div>
        </DialogContent>}
        </Dialog>
    </section>;
}
