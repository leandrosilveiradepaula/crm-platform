'use client';

import { useEffect, useId, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import {
    deletePatientReferral, getPatientHealthPlan, getPatientReferralUrl, listPatientReferrals, revealPatientPlanPassword,
    savePatientHealthPlan, savePatientReferral, suggestPatientReferral, type HealthPlanOption,
} from '@/app/(dashboard)/leads/health-plan-actions';
import { PATIENT_PLAN_LIMITS, type PatientHealthPlan as PlanData, type PatientReferral } from '@/config/patient-health-plan';

const field = 'h-9 w-full rounded-[var(--radius-control)] border border-input bg-background px-3 ds-type-body';
type Draft = { planId: string; cardNumber: string; holderName: string; cardValidUntil: string; startedOn: string };
const toDraft = (plan: PlanData | null): Draft => ({
    planId: plan?.planId ?? '', cardNumber: plan?.cardNumber ?? '', holderName: plan?.holderName ?? '', cardValidUntil: plan?.cardValidUntil ?? '', startedOn: plan?.startedOn ?? '',
});

/** The patient's health plan (card, password, start date) and the medical referrals received on WhatsApp. For Recepção, Gerente and Administrador. */
export function PatientHealthPlan({ leadId }: { leadId: string }) {
    const id = useId();
    const [state, setState] = useState<{ plan: PlanData | null; options: HealthPlanOption[] } | null>(null);
    const [draft, setDraft] = useState<Draft>(toDraft(null));
    const [password, setPassword] = useState('');
    const [shown, setShown] = useState('');
    const [referrals, setReferrals] = useState<PatientReferral[]>([]);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');

    const load = async () => {
        const [plan, items] = await Promise.all([getPatientHealthPlan(leadId), listPatientReferrals(leadId)]);
        if (!plan.success) { setError(plan.error); return; }
        setState(plan.value);
        setDraft(toDraft(plan.value.plan));
        setPassword('');
        setShown('');
        if (items.success) setReferrals(items.value); else setError(items.error);
    };
    useEffect(() => {
        let active = true;
        void Promise.all([getPatientHealthPlan(leadId), listPatientReferrals(leadId)]).then(([plan, items]) => {
            if (!active) return;
            if (!plan.success) { setError(plan.error); return; }
            setState(plan.value);
            setDraft(toDraft(plan.value.plan));
            if (items.success) setReferrals(items.value); else setError(items.error);
        });
        return () => { active = false; };
    }, [leadId]);

    if (!state) return error ? <p role="alert" className="py-2 text-metadata-ui text-destructive-readable">{error}</p> : null;
    const chosen = state.plan && state.plan.planId === draft.planId ? state.plan : null;
    const set = (key: keyof Draft) => (event: { target: { value: string } }) => setDraft({ ...draft, [key]: event.target.value });
    const run = async (action: () => Promise<{ success: true } | { success: false; error: string }>, done: string) => {
        setBusy(true); setError('');
        try {
            const result = await action();
            if (!result.success) throw new Error(result.error);
            await load();
            toast.success(done);
        } catch (failure) { setError(failure instanceof Error ? failure.message : 'Não foi possível salvar.'); } finally { setBusy(false); }
    };
    const savePlan = (extra: { password?: string | null } = {}) => run(() => savePatientHealthPlan(leadId, {
        planId: draft.planId || null, cardNumber: draft.cardNumber, holderName: draft.holderName,
        cardValidUntil: draft.cardValidUntil || null, startedOn: draft.startedOn || null, ...extra,
    }), draft.planId ? 'Plano do paciente salvo.' : 'Plano removido (paciente particular).');
    const reveal = async () => {
        setBusy(true); setError('');
        const result = await revealPatientPlanPassword(leadId);
        setBusy(false);
        if (result.success) setShown(result.value); else setError(result.error);
    };

    return <section className="space-y-2 border-b border-border py-2.5 ds-type-label" aria-labelledby={`${id}-title`}>
        <div>
            <Label id={`${id}-title`} className="text-muted-foreground">Plano de saúde</Label>
            <p className="mt-1 text-metadata-ui text-muted-foreground">Sem plano, o paciente é particular. A carteirinha, a senha e as regras seguem o cadastro de cada plano.</p>
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
            <label className="space-y-1 sm:col-span-2"><span className="text-metadata-ui text-muted-foreground">Plano</span>
                <select className={field} value={draft.planId} disabled={busy} onChange={set('planId')}>
                    <option value="">Particular (sem plano)</option>
                    {state.options.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
                    {state.plan && !state.options.some((option) => option.id === state.plan!.planId) && <option value={state.plan.planId}>{state.plan.planName} (fora da lista)</option>}
                </select></label>
            {draft.planId && <>
                <label className="space-y-1"><span className="text-metadata-ui text-muted-foreground">Carteirinha{chosen?.requires.card ? ' *' : ''}</span>
                    <input className={field} value={draft.cardNumber} maxLength={PATIENT_PLAN_LIMITS.card} disabled={busy} onChange={set('cardNumber')} /></label>
                <label className="space-y-1"><span className="text-metadata-ui text-muted-foreground">Titular (se não for o paciente)</span>
                    <input className={field} value={draft.holderName} maxLength={PATIENT_PLAN_LIMITS.holder} disabled={busy} onChange={set('holderName')} /></label>
                <label className="space-y-1"><span className="text-metadata-ui text-muted-foreground">Validade da carteirinha</span>
                    <input className={field} type="date" value={draft.cardValidUntil} disabled={busy} onChange={set('cardValidUntil')} /></label>
                <label className="space-y-1"><span className="text-metadata-ui text-muted-foreground">Início do plano (conta a carência)</span>
                    <input className={field} type="date" value={draft.startedOn} disabled={busy} onChange={set('startedOn')} /></label>
                <div className="space-y-1 sm:col-span-2">
                    <span className="text-metadata-ui text-muted-foreground">Senha do plano{chosen?.requires.password ? ' *' : ''} — cada vez que for mostrada, fica na auditoria</span>
                    <div className="flex flex-wrap items-center gap-2">
                        <input className={`${field} max-w-xs`} type="password" autoComplete="new-password" value={password} maxLength={PATIENT_PLAN_LIMITS.password} disabled={busy}
                            placeholder={state.plan?.hasPassword ? 'Senha salva — digite para trocar' : 'Digite a senha'} onChange={(event) => setPassword(event.target.value)} />
                        {state.plan?.hasPassword && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void reveal()}>Mostrar senha</Button>}
                        {state.plan?.hasPassword && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void savePlan({ password: null })}>Remover senha</Button>}
                    </div>
                    {shown && <p className="text-metadata-ui text-foreground">Senha: <span className="font-mono">{shown}</span> <button type="button" className="ml-2 underline" onClick={() => setShown('')}>Ocultar</button></p>}
                </div>
            </>}
            <div className="sm:col-span-2"><Button type="button" size="sm" disabled={busy} onClick={() => void savePlan(password ? { password } : {})}>Salvar plano</Button></div>
        </div>
        {state.plan && !state.plan.planStillAccepted && <p className="text-metadata-ui text-warning-readable">Este plano saiu da lista da clínica. Escolha outro ou deixe como particular.</p>}

        <div className="space-y-2 pt-1">
            <Label className="text-muted-foreground">Encaminhamento médico (CID)</Label>
            {referrals.length === 0
                ? <p className="text-metadata-ui text-muted-foreground">Nenhum encaminhamento salvo. Quando o paciente enviar o arquivo pelo WhatsApp, abra a conversa e clique em “Salvar como encaminhamento”.</p>
                : <ul className="space-y-2">{referrals.map((item) => <ReferralItem key={item.id} item={item} busy={busy} setBusy={setBusy} setError={setError} onChanged={load} />)}</ul>}
        </div>
        {error && <p role="alert" className="text-destructive-readable">{error}</p>}
    </section>;
}

function ReferralItem({ item, busy, setBusy, setError, onChanged }: {
    item: PatientReferral; busy: boolean; setBusy: (value: boolean) => void; setError: (value: string) => void; onChanged: () => Promise<void>;
}) {
    const id = useId();
    const [cid, setCid] = useState(item.cid);
    const [doctor, setDoctor] = useState(item.doctorName);
    const [issuedOn, setIssuedOn] = useState(item.issuedOn ?? '');
    const [validUntil, setValidUntil] = useState(item.validUntil ?? '');
    const [sessions, setSessions] = useState(item.sessionsAuthorized === null ? '' : String(item.sessionsAuthorized));
    const [signed, setSigned] = useState(item.signatureConfirmed);
    const isImage = item.mimeType !== 'application/pdf';

    const act = async (action: () => Promise<{ success: true } | { success: false; error: string }>, done: string) => {
        setBusy(true); setError('');
        try {
            const result = await action();
            if (!result.success) throw new Error(result.error);
            await onChanged();
            toast.success(done);
        } catch (failure) { setError(failure instanceof Error ? failure.message : 'Não foi possível concluir.'); } finally { setBusy(false); }
    };
    const open = async () => {
        setBusy(true); setError('');
        const result = await getPatientReferralUrl(item.id);
        setBusy(false);
        if (result.success) window.open(result.value, '_blank', 'noopener,noreferrer'); else setError(result.error);
    };
    const suggest = async () => {
        if (!window.confirm('A imagem do encaminhamento será enviada ao provedor de IA configurado para sugerir CID, médico e data. Continuar?')) return;
        setBusy(true); setError('');
        const result = await suggestPatientReferral(item.id);
        setBusy(false);
        if (!result.success) { setError(result.error); return; }
        if (result.value.cid) setCid(result.value.cid);
        if (result.value.doctorName) setDoctor(result.value.doctorName);
        if (result.value.issuedOn) setIssuedOn(result.value.issuedOn);
        toast.success('Sugestão preenchida. Confira com o arquivo e salve.');
    };

    return <li className="space-y-2 rounded-[var(--radius-control)] border border-border p-3">
        <p className="text-metadata-ui text-muted-foreground">Recebido em {new Date(item.createdAt).toLocaleDateString('pt-BR')} · {signed && item.signatureConfirmedAt ? 'assinatura conferida' : 'assinatura ainda não conferida'}</p>
        <div className="grid gap-2 sm:grid-cols-3">
            <label className="space-y-1"><span className="text-metadata-ui text-muted-foreground">CID</span>
                <input className={field} value={cid} maxLength={20} placeholder="F41.1" disabled={busy} onChange={(event) => setCid(event.target.value)} /></label>
            <label className="space-y-1"><span className="text-metadata-ui text-muted-foreground">Médico</span>
                <input className={field} value={doctor} maxLength={200} disabled={busy} onChange={(event) => setDoctor(event.target.value)} /></label>
            <label className="space-y-1"><span className="text-metadata-ui text-muted-foreground">Data do encaminhamento</span>
                <input className={field} type="date" value={issuedOn} disabled={busy} onChange={(event) => setIssuedOn(event.target.value)} /></label>
        </div>
        <div className="grid gap-2 sm:grid-cols-3">
            <label className="space-y-1"><span className="text-metadata-ui text-muted-foreground">Vale até (se o encaminhamento disser)</span>
                <input className={field} type="date" value={validUntil} disabled={busy} onChange={(event) => setValidUntil(event.target.value)} /></label>
            <label className="space-y-1"><span className="text-metadata-ui text-muted-foreground">Sessões autorizadas (se disser)</span>
                <input className={field} inputMode="numeric" value={sessions} maxLength={3} placeholder="Sem limite" disabled={busy} onChange={(event) => setSessions(event.target.value.replace(/\D/g, ''))} /></label>
        </div>
        <label htmlFor={`${id}-sig`} className="flex items-start gap-3 text-metadata-ui text-foreground">
            <Checkbox id={`${id}-sig`} checked={signed} disabled={busy} onCheckedChange={(checked) => setSigned(checked === true)} />
            <span>Conferi o arquivo: tem o CID e a assinatura do médico.</span>
        </label>
        <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void open()}>Abrir arquivo</Button>
            {isImage && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void suggest()}>Sugerir com IA</Button>}
            <Button type="button" size="sm" disabled={busy} onClick={() => void act(() => savePatientReferral(item.id, { cid, doctorName: doctor, issuedOn: issuedOn || null, validUntil: validUntil || null, sessionsAuthorized: sessions ? Number(sessions) : null, signatureConfirmed: signed }), 'Encaminhamento salvo.')}>Salvar</Button>
            <Button type="button" size="sm" variant="outline" className="text-destructive-readable" disabled={busy}
                onClick={() => { if (window.confirm('Apagar este encaminhamento e o arquivo?')) void act(() => deletePatientReferral(item.id), 'Encaminhamento apagado.'); }}>Apagar</Button>
        </div>
    </li>;
}
