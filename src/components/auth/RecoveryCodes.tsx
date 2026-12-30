'use client';

import { useState } from 'react';
import { Copy, KeyRound } from 'lucide-react';
import { Button } from '@/components/ui/button';

interface RecoveryCodesProps {
    codes: string[];
    actionLabel: string;
    onDone: () => void;
}

/** The recovery codes of the two-step sign-in, shown once. */
export function RecoveryCodes({ codes, actionLabel, onDone }: RecoveryCodesProps) {
    const [copied, setCopied] = useState(false);

    async function copy() {
        try {
            await navigator.clipboard.writeText(codes.join('\n'));
            setCopied(true);
        } catch {
            setCopied(false);
        }
    }

    return (
        <section className="space-y-4" aria-labelledby="mfa-recovery-title">
            <div className="flex items-center gap-3">
                <KeyRound className="h-6 w-6 text-primary" aria-hidden="true" />
                <div>
                    <h2 id="mfa-recovery-title" className="text-section-title font-black text-foreground">Guarde os códigos de recuperação</h2>
                    <p className="text-metadata-ui font-semibold text-muted-foreground">
                        Cada código vale uma vez e substitui o aplicativo se você perder o celular. Eles não aparecem de novo.
                    </p>
                </div>
            </div>
            <ul className="grid grid-cols-2 gap-2 rounded-[var(--radius-panel)] border border-border bg-muted/20 p-3 font-mono font-bold text-foreground" aria-label="Códigos de recuperação">
                {codes.map((code) => <li key={code}>{code}</li>)}
            </ul>
            <div className="flex flex-wrap justify-between gap-2">
                <Button type="button" variant="ghost" size="sm" onClick={() => void copy()}>
                    <Copy className="h-4 w-4" aria-hidden="true" />{copied ? 'Copiados' : 'Copiar códigos'}
                </Button>
                <Button type="button" onClick={onDone}>{actionLabel}</Button>
            </div>
        </section>
    );
}
