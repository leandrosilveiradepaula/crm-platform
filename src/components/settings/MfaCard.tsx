'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { ShieldCheck, ShieldOff } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { RecoveryCodes } from '@/components/auth/RecoveryCodes';
import { MFA_MESSAGES, type MfaOverview } from '@/config/mfa';
import {
    confirmMfaEnrollment, disableMfa, getMfaOverview, regenerateRecoveryCodes, setMfaPolicy, startMfaEnrollment,
} from '@/app/(dashboard)/settings/mfa-actions';

type Mode = 'idle' | 'start' | 'confirm' | 'disable' | 'renew';

/**
 * "Verificação em duas etapas" in Segurança: turn it on with an authenticator
 * app, renew the recovery codes, turn it off, and (for those who manage the
 * clinic) require it of every person.
 */
export const MfaCard = () => {
    const [overview, setOverview] = useState<MfaOverview | null>(null);
    const [mode, setMode] = useState<Mode>('idle');
    const [password, setPassword] = useState('');
    const [code, setCode] = useState('');
    const [enrollment, setEnrollment] = useState<{ token: string; qr: string; secret: string } | null>(null);
    const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);
    const [busy, setBusy] = useState(false);
    const [loadFailed, setLoadFailed] = useState(false);

    const refresh = useCallback(async () => {
        try { setOverview(await getMfaOverview()); setLoadFailed(false); } catch { setLoadFailed(true); }
    }, []);
    useEffect(() => {
        let current = true;
        getMfaOverview().then((value) => { if (current) { setOverview(value); setLoadFailed(false); } }, () => { if (current) setLoadFailed(true); });
        return () => { current = false; };
    }, []);

    const reset = () => { setMode('idle'); setPassword(''); setCode(''); setEnrollment(null); };

    async function run(work: () => Promise<void>) {
        setBusy(true);
        try { await work(); } catch { toast.error('Não foi possível concluir agora.'); } finally { setBusy(false); }
    }

    const start = (e: React.FormEvent) => { e.preventDefault(); void run(async () => {
        const result = await startMfaEnrollment(password);
        if (!result.success) { toast.error(result.error); return; }
        setEnrollment({ token: result.token, qr: result.qr, secret: result.secret });
        setPassword(''); setCode(''); setMode('confirm');
    }); };

    const confirm = (e: React.FormEvent) => { e.preventDefault(); if (!enrollment) return; void run(async () => {
        const result = await confirmMfaEnrollment(enrollment.token, code);
        if (!result.success) { toast.error(result.error); return; }
        setRecoveryCodes(result.recoveryCodes); reset(); await refresh();
        toast.success('Verificação em duas etapas ativada.');
    }); };

    const disable = (e: React.FormEvent) => { e.preventDefault(); void run(async () => {
        const result = await disableMfa(password, code);
        if (!result.success) { toast.error(result.error); return; }
        reset(); await refresh(); toast.success('Verificação em duas etapas desativada.');
    }); };

    const renew = (e: React.FormEvent) => { e.preventDefault(); void run(async () => {
        const result = await regenerateRecoveryCodes(password, code);
        if (!result.success) { toast.error(result.error); return; }
        setRecoveryCodes(result.recoveryCodes); reset(); await refresh();
    }); };

    const togglePolicy = () => { if (!overview) return; void run(async () => {
        const result = await setMfaPolicy(!overview.required);
        if (!result.success) { toast.error(result.error); return; }
        await refresh();
        toast.success(overview.required ? 'A verificação deixou de ser obrigatória.' : 'A verificação passa a ser obrigatória no próximo acesso de cada pessoa.');
    }); };

    const passwordField = (
        <div className="space-y-1.5">
            <label htmlFor="mfa-password" className="ds-type-label font-semibold text-foreground">Sua senha</label>
            <Input id="mfa-password" type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </div>
    );
    const codeField = (label: string) => (
        <div className="space-y-1.5">
            <label htmlFor="mfa-code-field" className="ds-type-label font-semibold text-foreground">{label}</label>
            <Input id="mfa-code-field" inputMode="text" autoComplete="one-time-code" required maxLength={14} value={code} onChange={(e) => setCode(e.target.value)} className="font-mono tracking-widest" />
        </div>
    );

    return (
        <section className="rounded-[var(--radius-panel)] border border-border bg-card p-6" aria-labelledby="security-mfa-title">
            <div className="mb-6 flex gap-4">
                <div className="h-fit rounded-[var(--radius-panel)] bg-primary/10 p-3">
                    {overview?.enrolled ? <ShieldCheck className="h-5 w-5 text-primary" aria-hidden="true" /> : <ShieldOff className="h-5 w-5 text-primary" aria-hidden="true" />}
                </div>
                <div>
                    <h3 id="security-mfa-title" className="ds-type-section-title text-foreground">Verificação em duas etapas</h3>
                    <p className="mt-1 ds-type-body text-muted-foreground">
                        Além da senha, o acesso pede um código de 6 números de um aplicativo autenticador. Protege os dados dos pacientes se a senha vazar.
                    </p>
                </div>
            </div>

            {loadFailed && <p role="alert" className="ds-type-body text-destructive-readable">Não foi possível carregar agora.</p>}
            {!overview && !loadFailed && <p className="ds-type-body text-muted-foreground" role="status">Carregando…</p>}

            {recoveryCodes && (
                <div className="mb-6 max-w-xl rounded-[var(--radius-panel)] border border-border p-4">
                    <RecoveryCodes codes={recoveryCodes} actionLabel="Guardei os códigos" onDone={() => setRecoveryCodes(null)} />
                </div>
            )}

            {overview && !recoveryCodes && (
                <div className="max-w-xl space-y-4">
                    <p className="ds-type-body text-foreground" role="status">
                        {overview.enrolled
                            ? `Ativada. Códigos de recuperação restantes: ${overview.recoveryCodesLeft}.`
                            : 'Desativada para a sua conta.'}
                        {overview.required && ' A clínica exige este passo de todas as pessoas.'}
                    </p>

                    {mode === 'idle' && !overview.enrolled && (
                        <>
                            {!overview.ready && <p className="ds-type-body text-muted-foreground">{MFA_MESSAGES.notReady}</p>}
                            <Button type="button" disabled={!overview.ready} onClick={() => setMode('start')}>Ativar</Button>
                        </>
                    )}
                    {mode === 'idle' && overview.enrolled && (
                        <div className="flex flex-wrap gap-2">
                            <Button type="button" variant="outline" onClick={() => setMode('renew')}>Gerar novos códigos de recuperação</Button>
                            <Button type="button" variant="outline" disabled={overview.required} onClick={() => setMode('disable')}>Desativar</Button>
                        </div>
                    )}

                    {mode === 'start' && (
                        <form onSubmit={start} className="space-y-4">
                            {passwordField}
                            <div className="flex gap-2"><Button type="submit" disabled={busy}>Continuar</Button><Button type="button" variant="ghost" onClick={reset}>Cancelar</Button></div>
                        </form>
                    )}
                    {mode === 'confirm' && enrollment && (
                        <form onSubmit={confirm} className="space-y-4">
                            <p className="ds-type-body text-foreground">Leia o código com o aplicativo autenticador do celular e digite os 6 números que ele mostrar.</p>
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img src={enrollment.qr} alt="Código QR para o aplicativo autenticador" width={192} height={192} className="rounded-[var(--radius-panel)] border border-border bg-white" />
                            <p className="ds-type-label text-muted-foreground">Sem câmera? Digite esta chave no aplicativo: <span className="font-mono font-bold text-foreground break-all">{enrollment.secret}</span></p>
                            {codeField('Código do aplicativo')}
                            <div className="flex gap-2"><Button type="submit" disabled={busy || code.trim().length < 6}>Confirmar</Button><Button type="button" variant="ghost" onClick={reset}>Cancelar</Button></div>
                        </form>
                    )}
                    {(mode === 'disable' || mode === 'renew') && (
                        <form onSubmit={mode === 'disable' ? disable : renew} className="space-y-4">
                            {passwordField}
                            {codeField('Código do aplicativo ou de recuperação')}
                            <div className="flex gap-2">
                                <Button type="submit" disabled={busy || code.trim().length < 6}>{mode === 'disable' ? 'Desativar' : 'Gerar novos códigos'}</Button>
                                <Button type="button" variant="ghost" onClick={reset}>Cancelar</Button>
                            </div>
                        </form>
                    )}

                    {overview.canManagePolicy && (
                        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
                            <p className="ds-type-body text-muted-foreground max-w-md">
                                {overview.required
                                    ? 'Todas as pessoas da clínica precisam usar a verificação para entrar.'
                                    : 'Exigir a verificação de todas as pessoas da clínica. Quem ainda não ativou faz isso no próximo acesso.'}
                            </p>
                            <Button type="button" variant="outline" disabled={busy || (!overview.required && !overview.ready)} onClick={togglePolicy}>
                                {overview.required ? 'Deixar de exigir' : 'Exigir de todos'}
                            </Button>
                        </div>
                    )}
                </div>
            )}
        </section>
    );
};
