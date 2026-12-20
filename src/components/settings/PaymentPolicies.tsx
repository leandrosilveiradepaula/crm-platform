'use client';

import { useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Dialog, DialogContent, DialogDescription, DialogTitle } from '@/components/ui/dialog';
import { activatePaymentPolicies, getPaymentPolicies, previewPaymentPolicyConversion, savePaymentPolicy } from '@/app/(dashboard)/settings/payment-policy-actions';
import type { PaymentPolicy, PaymentPolicyInput } from '@/services/PaymentPolicyService';

type State = Awaited<ReturnType<typeof getPaymentPolicies>>;
const names: Record<string, string> = { monthly: 'Mensal', after_session: 'Após a sessão', booking: 'No agendamento', unmatched: 'Sem correspondência' };
const selectClass = 'focus-ring h-9 w-full rounded-[var(--radius-control)] border border-border bg-background px-2 ds-type-body text-foreground';
const blank = (): PaymentPolicyInput => ({ id: null, name: '', trigger_kind: 'monthly', scope: 'all_open', weekday: null, monthly_day: 5, active: true });
const summary = (policy: PaymentPolicy) => `${policy.trigger_kind === 'monthly' ? `Todo dia ${policy.monthly_day}` : policy.trigger_kind === 'weekly' ? 'Toda semana' : policy.trigger_kind === 'booking' ? 'No agendamento' : 'Após a sessão'} · ${policy.scope === 'all_open' ? 'tudo em aberto' : 'só a consulta que disparou'}`;

export function WeeklyDaySelect({ value, onChange }: { value: number | null; onChange: (day: number) => void }) {
    return <select id="policy-weekday" className={selectClass} value={value ?? 1} onChange={(event) => onChange(Number(event.target.value))}>{['Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado', 'Domingo'].map((day, i) => <option key={day} value={i + 1}>{day}</option>)}</select>;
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
    const dayChanged = Boolean(original && original.monthly_day !== editing?.monthly_day && patientCount > 0);
    async function reload() {
        const next = await getPaymentPolicies(); setState(next); onActivationChange(next.active);
    }
    useEffect(() => { let alive = true; getPaymentPolicies().then((next) => { if (alive) { setState(next); onActivationChange(next.active); } }).catch(() => { if (alive) setError('Não foi possível carregar as políticas.'); }); return () => { alive = false; }; }, [onActivationChange]);
    async function run(action: () => Promise<void>) {
        setBusy(true); setError('');
        try { await action(); } catch (e) { setError(e instanceof Error ? e.message : 'Não foi possível concluir.'); } finally { setBusy(false); }
    }
    async function save(value: PaymentPolicyInput) {
        await run(async () => { if (value.trigger_kind === 'monthly' && (value.monthly_day === null || value.monthly_day < 1 || value.monthly_day > 31)) throw new Error('Informe um dia de 1 a 31.');
            if (dayChanged && !dayConfirmed) throw new Error('Confirme a mudança do dia para os pacientes vinculados.');
            await savePaymentPolicy({ ...value, confirmedCount: dayChanged ? patientCount : null }); await reload(); setEditing(null); setDayConfirmed(false); toast.success('Política salva.'); });
    }
    return <section className="space-y-3" aria-labelledby="policies-title">
        <h5 id="policies-title" className="ds-type-body font-semibold">Políticas de pagamento</h5>
        {error && <p role="alert" className="text-warning-readable">{error}</p>}
        {!state && !error && <p role="status">Carregando…</p>}
        {state && !state.active && <>
            <p className="ds-type-label text-muted-foreground">Confira como os pacientes serão convertidos antes de ativar. O texto atual será preservado.</p>
            {!preview ? <Button type="button" variant="outline" disabled={busy} onClick={() => void run(async () => setPreview(await previewPaymentPolicyConversion()))}>Conferir conversão</Button>
                : <div className="space-y-2 rounded-[var(--radius-control)] border border-border bg-surface-subtle p-3">
                    <h6 className="font-semibold">Conferir conversão</h6>
                    <ul>{preview.map((row, index) => <li key={`${row.policy_key}-${index}`}>{row.previous_method?.trim() || 'Sem texto'} → {names[row.policy_key]}: {row.patient_count}</li>)}</ul>
                    <p>{preview.filter((row) => row.policy_key !== 'unmatched').reduce((sum, row) => sum + Number(row.patient_count), 0)} com política · {preview.filter((row) => row.policy_key === 'unmatched').reduce((sum, row) => sum + Number(row.patient_count), 0)} sem política / {preview.reduce((sum, row) => sum + Number(row.patient_count), 0)} no total</p>
                    <p className="ds-type-label text-muted-foreground">Pacientes sem correspondência ficarão sem política e não receberão cobrança mensal; o pagamento antecipado continua disponível.</p>
                    <Button type="button" disabled={busy} onClick={() => void run(async () => { await activatePaymentPolicies(Object.fromEntries(['after_session', 'monthly', 'booking', 'unmatched'].map((key) => [key, preview.filter((row) => row.policy_key === key).reduce((sum, row) => sum + Number(row.patient_count), 0)]))); await reload(); setPreview(null); })}>Ativar políticas</Button>
                    <Button type="button" variant="outline" disabled={busy} onClick={() => void run(async () => setPreview(await previewPaymentPolicyConversion()))}>Atualizar conferência</Button>
                    <Button type="button" variant="outline" onClick={() => setPreview(null)}>Agora não</Button>
                </div>}
        </>}
        {state?.active && <>
            <ul className="space-y-2">{state.policies.map((policy: PaymentPolicy) => {
                const count = state.counts.find((row) => row.policy_id === policy.id)?.patient_count ?? 0;
                return <li key={policy.id} className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-control)] border border-border p-3">
                    <span><strong>{policy.name}</strong> · {summary(policy)} · {count} pacientes · {policy.active ? 'Ativa' : 'Inativa'}</span>
                    <span className="flex flex-wrap gap-2"><Button type="button" variant="outline" size="sm" onClick={() => { setDayConfirmed(false); setEditing(policy); }}>Editar</Button>
                        {policy.active ? <Button type="button" variant="outline" size="sm" disabled={busy || count > 0} title={count ? `${count} pacientes usam esta política` : undefined} onClick={() => void save({ ...policy, active: false })}>Desativar</Button> : <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => void save({ ...policy, active: true })}>Reativar</Button>}</span>
                </li>;
            })}</ul>
            <Button type="button" variant="outline" onClick={() => { setDayConfirmed(false); setEditing(blank()); }}>Nova política</Button>
        </>}
        <Dialog open={Boolean(editing)} onOpenChange={(open) => { if (!open) setEditing(null); }}>
        {editing && <DialogContent className="max-h-[90vh] overflow-y-auto">
            <DialogTitle>{editing.id ? 'Editar política' : 'Nova política'}</DialogTitle>
            <DialogDescription>Defina quando e quais consultas serão cobradas.</DialogDescription>
            {error && <p role="alert" className="text-warning-readable">{error}</p>}
            <Label htmlFor="policy-name">Nome</Label><Input id="policy-name" maxLength={60} value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
            <Label htmlFor="policy-trigger">Quando cobrar</Label><select id="policy-trigger" className={selectClass} disabled={patientCount > 0} value={editing.trigger_kind} onChange={(e) => {
                const trigger = e.target.value as PaymentPolicy['trigger_kind'];
                setEditing({ ...editing, trigger_kind: trigger, weekday: trigger === 'weekly' ? 1 : null, monthly_day: trigger === 'monthly' ? 5 : null, scope: trigger === 'booking' ? 'triggering_appointment' : 'all_open' });
            }}><option value="after_session">Após a sessão</option><option value="booking">No agendamento</option><option value="weekly" disabled>Toda semana (em breve)</option><option value="monthly">Todo mês</option></select>
            {editing.trigger_kind === 'weekly' && <><Label htmlFor="policy-weekday">Dia da semana</Label><WeeklyDaySelect value={editing.weekday} onChange={(weekday) => setEditing({ ...editing, weekday })} /></>}
            {editing.trigger_kind === 'monthly' && <><Label htmlFor="policy-day">Dia do mês</Label><Input id="policy-day" type="number" min={1} max={31} value={editing.monthly_day ?? ''} onChange={(e) => { setDayConfirmed(false); setEditing({ ...editing, monthly_day: e.target.value === '' ? null : Number(e.target.value) }); }} /><p className="ds-type-label text-muted-foreground">Em mês mais curto, vence no último dia.</p>{dayChanged && <label><input type="checkbox" checked={dayConfirmed} onChange={(e) => setDayConfirmed(e.target.checked)} /> Confirmo a alteração do dia para {patientCount} pacientes vinculados.</label>}</>}
            <Label htmlFor="policy-scope">O que cobrar</Label><select id="policy-scope" className={selectClass} disabled={patientCount > 0} value={editing.scope} onChange={(e) => setEditing({ ...editing, scope: e.target.value as PaymentPolicy['scope'] })}><option value="all_open">Todas as consultas em aberto</option><option value="triggering_appointment" disabled={editing.trigger_kind === 'weekly' || editing.trigger_kind === 'monthly'}>Só a consulta que disparou</option></select>
            <div className="flex flex-wrap gap-2"><Button type="button" disabled={busy || !editing.name.trim()} onClick={() => void save(editing)}>Salvar</Button><Button type="button" variant="outline" onClick={() => setEditing(null)}>Cancelar</Button></div>
        </DialogContent>}
        </Dialog>
    </section>;
}
