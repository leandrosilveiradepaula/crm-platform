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
const blank = (): PaymentPolicyInput => ({ id: null, name: '', trigger_kind: 'weekly', scope: 'all_open', weekday: 1, monthly_day: null, active: true });

export function PaymentPolicies({ onActivationChange }: { onActivationChange: (active: boolean) => void }) {
    const [state, setState] = useState<State | null>(null);
    const [preview, setPreview] = useState<Awaited<ReturnType<typeof previewPaymentPolicyConversion>> | null>(null);
    const [editing, setEditing] = useState<PaymentPolicyInput | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');
    async function reload() {
        const next = await getPaymentPolicies(); setState(next); onActivationChange(next.active);
    }
    useEffect(() => { let alive = true; getPaymentPolicies().then((next) => { if (alive) { setState(next); onActivationChange(next.active); } }).catch(() => { if (alive) setError('Não foi possível carregar as políticas.'); }); return () => { alive = false; }; }, [onActivationChange]);
    async function run(action: () => Promise<void>) {
        setBusy(true); setError('');
        try { await action(); } catch (e) { setError(e instanceof Error ? e.message : 'Não foi possível concluir.'); } finally { setBusy(false); }
    }
    async function save(value: PaymentPolicyInput) {
        await run(async () => { await savePaymentPolicy(value); await reload(); setEditing(null); toast.success('Política salva.'); });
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
                    <ul>{['after_session', 'monthly', 'booking', 'unmatched'].map((key) => <li key={key}>{names[key]}: {preview.find((row) => row.policy_key === key)?.patient_count ?? 0}</li>)}</ul>
                    <p className="ds-type-label text-muted-foreground">Pacientes sem correspondência ficarão sem política e não receberão cobrança.</p>
                    <Button type="button" disabled={busy} onClick={() => void run(async () => { await activatePaymentPolicies(Object.fromEntries(['after_session', 'monthly', 'booking', 'unmatched'].map((key) => [key, preview.find((row) => row.policy_key === key)?.patient_count ?? 0]))); await reload(); setPreview(null); })}>Ativar políticas</Button>
                    <Button type="button" variant="outline" disabled={busy} onClick={() => void run(async () => setPreview(await previewPaymentPolicyConversion()))}>Atualizar conferência</Button>
                </div>}
        </>}
        {state?.active && <>
            <ul className="space-y-2">{state.policies.map((policy: PaymentPolicy) => {
                const count = state.counts.find((row) => row.policy_id === policy.id)?.patient_count ?? 0;
                return <li key={policy.id} className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-control)] border border-border p-3">
                    <span><strong>{policy.name}</strong> · {count} pacientes · {policy.active ? 'Ativa' : 'Inativa'}</span>
                    <span className="flex flex-wrap gap-2"><Button type="button" variant="outline" size="sm" onClick={() => setEditing(policy)}>Editar</Button>
                        {policy.active && <Button type="button" variant="outline" size="sm" disabled={busy || count > 0} title={count ? `${count} pacientes usam esta política` : undefined} onClick={() => void save({ ...policy, active: false })}>Desativar</Button>}</span>
                </li>;
            })}</ul>
            <Button type="button" variant="outline" onClick={() => setEditing(blank())}>Nova política</Button>
        </>}
        <Dialog open={Boolean(editing)} onOpenChange={(open) => { if (!open) setEditing(null); }}>
        {editing && <DialogContent className="max-h-[90vh] overflow-y-auto">
            <DialogTitle>{editing.id ? 'Editar política' : 'Nova política'}</DialogTitle>
            <DialogDescription>Defina quando e quais consultas serão cobradas.</DialogDescription>
            {error && <p role="alert" className="text-warning-readable">{error}</p>}
            <Label htmlFor="policy-name">Nome</Label><Input id="policy-name" maxLength={60} value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} />
            <Label htmlFor="policy-trigger">Quando cobrar</Label><select id="policy-trigger" className={selectClass} value={editing.trigger_kind} onChange={(e) => {
                const trigger = e.target.value as PaymentPolicy['trigger_kind'];
                setEditing({ ...editing, trigger_kind: trigger, weekday: trigger === 'weekly' ? 1 : null, monthly_day: trigger === 'monthly' ? 5 : null, scope: trigger === 'weekly' || trigger === 'monthly' ? 'all_open' : editing.scope });
            }}><option value="after_session">Após cada sessão</option><option value="booking">No agendamento</option><option value="weekly">Toda semana</option><option value="monthly">Todo mês</option></select>
            {editing.trigger_kind === 'weekly' && <><Label htmlFor="policy-weekday">Dia da semana</Label><select id="policy-weekday" className={selectClass} value={editing.weekday ?? 1} onChange={(e) => setEditing({ ...editing, weekday: Number(e.target.value) })}>{['Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado', 'Domingo'].map((day, i) => <option key={day} value={i + 1}>{day}</option>)}</select></>}
            {editing.trigger_kind === 'monthly' && <><Label htmlFor="policy-day">Dia do mês</Label><Input id="policy-day" type="number" min={1} max={31} value={editing.monthly_day ?? ''} onChange={(e) => setEditing({ ...editing, monthly_day: Number(e.target.value) })} /><p className="ds-type-label text-muted-foreground">Em mês mais curto, vence no último dia.</p></>}
            <Label htmlFor="policy-scope">O que cobrar</Label><select id="policy-scope" className={selectClass} value={editing.scope} onChange={(e) => setEditing({ ...editing, scope: e.target.value as PaymentPolicy['scope'] })}><option value="all_open">Todas as consultas em aberto</option><option value="triggering_appointment" disabled={editing.trigger_kind === 'weekly' || editing.trigger_kind === 'monthly'}>Só a consulta que disparou</option></select>
            <div className="flex flex-wrap gap-2"><Button type="button" disabled={busy || !editing.name.trim()} onClick={() => void save(editing)}>Salvar</Button><Button type="button" variant="outline" onClick={() => setEditing(null)}>Cancelar</Button></div>
        </DialogContent>}
        </Dialog>
    </section>;
}
