'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Loader2, Lock } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { PASSWORD_LIMITS, RESET_MESSAGES, passwordProblem } from '@/config/password-reset';
import { redeemPasswordLink } from '../actions';

export function ResetPasswordForm({ token }: { token: string }) {
    const [password, setPassword] = useState('');
    const [confirmation, setConfirmation] = useState('');
    const [error, setError] = useState<string | null>(null);
    const [done, setDone] = useState(false);
    const [loading, setLoading] = useState(false);

    async function submit(event: React.FormEvent) {
        event.preventDefault();
        const problem = passwordProblem(password, confirmation);
        if (problem) { setError(problem); return; }
        setLoading(true);
        setError(null);
        try {
            const result = await redeemPasswordLink(token, password, confirmation);
            if (result.success) setDone(true); else setError(result.error);
        } catch {
            setError(RESET_MESSAGES.unavailable);
        } finally {
            setLoading(false);
        }
    }

    if (done) {
        return (
            <div className="space-y-4">
                <p role="status" className="text-body-ui text-foreground">{RESET_MESSAGES.done}</p>
                <Link href="/login" className="inline-block text-body-ui font-bold text-primary underline-offset-2 hover:underline">Ir para a entrada</Link>
            </div>
        );
    }

    return (
        <form onSubmit={submit} className="space-y-4" noValidate>
            {error && <p role="alert" className="rounded-[var(--radius-panel)] border border-destructive/30 bg-destructive/10 p-3 text-metadata-ui font-bold text-destructive-readable">{error}</p>}
            <div className="space-y-2">
                <Label htmlFor="new-password" className="text-muted-foreground text-metadata-ui font-black tracking-normal">Nova senha</Label>
                <div className="relative">
                    <Lock className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                    <Input id="new-password" type="password" autoComplete="new-password" value={password} onChange={(e) => setPassword(e.target.value)}
                        className="h-11 pl-10" minLength={PASSWORD_LIMITS.min} maxLength={PASSWORD_LIMITS.max} required />
                </div>
                <p className="text-metadata-ui text-muted-foreground">De {PASSWORD_LIMITS.min} a {PASSWORD_LIMITS.max} caracteres, com letras maiúsculas, minúsculas, números e símbolos.</p>
            </div>
            <div className="space-y-2">
                <Label htmlFor="confirm-password" className="text-muted-foreground text-metadata-ui font-black tracking-normal">Repita a nova senha</Label>
                <Input id="confirm-password" type="password" autoComplete="new-password" value={confirmation} onChange={(e) => setConfirmation(e.target.value)}
                    className="h-11" maxLength={PASSWORD_LIMITS.max} required />
            </div>
            <Button size="lg" className="w-full" disabled={loading}>
                {loading ? <Loader2 className="h-5 w-5 animate-spin" /> : 'Trocar senha'}
            </Button>
        </form>
    );
}
