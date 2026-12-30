'use client';

import { useState } from 'react';
import { AlertCircle, ArrowRight, Loader2, ShieldCheck } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { RecoveryCodes } from '@/components/auth/RecoveryCodes';

export type MfaStepAnswer = { error: string } | { recoveryCodes: string[] } | undefined;

interface MfaStepProps {
    /** `verify`: the person already uses an authenticator app. `enroll`: the clinic requires it and this is the first time. */
    mode: 'verify' | 'enroll';
    qr?: string;
    secret?: string;
    onSubmit: (code: string) => Promise<MfaStepAnswer>;
    onCancel: () => void;
    /** Called after the recovery codes were shown and the person went on. */
    onDone: () => void;
}

/** The second step of the sign-in: the 6-digit code, or a recovery code. */
export function MfaStep({ mode, qr, secret, onSubmit, onCancel, onDone }: MfaStepProps) {
    const [code, setCode] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [recoveryCodes, setRecoveryCodes] = useState<string[] | null>(null);

    if (recoveryCodes) return <RecoveryCodes codes={recoveryCodes} actionLabel="Continuar" onDone={onDone} />;

    async function submit(event: React.FormEvent) {
        event.preventDefault();
        setBusy(true);
        setError(null);
        try {
            const answer = await onSubmit(code);
            if (answer && 'error' in answer) setError(answer.error);
            else if (answer && 'recoveryCodes' in answer) setRecoveryCodes(answer.recoveryCodes);
        } catch {
            setError('Não foi possível verificar agora. Tente de novo.');
        } finally {
            setBusy(false);
        }
    }

    return (
        <form onSubmit={(event) => void submit(event)} className="space-y-4" aria-labelledby="mfa-step-title">
            <div className="flex items-center gap-3">
                <ShieldCheck className="h-6 w-6 text-primary" aria-hidden="true" />
                <div>
                    <h2 id="mfa-step-title" className="text-section-title font-black text-foreground">
                        {mode === 'enroll' ? 'Ative a verificação em duas etapas' : 'Verificação em duas etapas'}
                    </h2>
                    <p className="text-metadata-ui font-semibold text-muted-foreground">
                        {mode === 'enroll'
                            ? 'A clínica exige este passo. Leia o código com um aplicativo autenticador e digite os 6 números.'
                            : 'Digite o código de 6 números do aplicativo autenticador, ou um código de recuperação.'}
                    </p>
                </div>
            </div>

            {error && (
                <div role="alert" className="p-3 bg-destructive/10 border border-destructive/30 rounded-[var(--radius-panel)] flex items-center gap-3 text-destructive-readable text-metadata-ui font-black">
                    <AlertCircle className="h-4 w-4 flex-shrink-0" aria-hidden="true" />
                    {error}
                </div>
            )}

            {mode === 'enroll' && qr && (
                <div className="flex flex-col items-center gap-2">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={qr} alt="Código QR para o aplicativo autenticador" width={192} height={192} className="rounded-[var(--radius-panel)] border border-border bg-white" />
                    {secret && (
                        <p className="text-metadata-ui text-muted-foreground text-center">
                            Sem câmera? Digite esta chave no aplicativo: <span className="font-mono font-bold text-foreground break-all">{secret}</span>
                        </p>
                    )}
                </div>
            )}

            <div className="space-y-2">
                <Label htmlFor="mfa-code" className="text-muted-foreground text-metadata-ui font-black tracking-normal">Código</Label>
                <Input id="mfa-code" name="code" value={code} onChange={(event) => setCode(event.target.value)}
                    inputMode="text" autoComplete="one-time-code" autoFocus required maxLength={14}
                    className="h-11 bg-muted/20 border-border text-foreground rounded-[var(--radius-panel)] font-mono font-bold tracking-widest" />
            </div>

            <Button size="lg" className="w-full" disabled={busy || code.trim().length < 6}>
                {busy ? <Loader2 className="h-5 w-5 animate-spin" aria-label="Verificando" /> : (<>Verificar<ArrowRight className="h-5 w-5 ml-2" aria-hidden="true" /></>)}
            </Button>
            <button type="button" onClick={onCancel} className="w-full text-metadata-ui text-muted-foreground hover:text-primary font-black tracking-normal transition-colors">
                Voltar para e-mail e senha
            </button>
        </form>
    );
}
