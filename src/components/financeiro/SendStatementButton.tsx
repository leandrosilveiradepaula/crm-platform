'use client';

import { useState } from 'react';
import { sendPatientStatement, type SendStatementResult } from '@/app/(dashboard)/financeiro/extrato/actions';
import { Button } from '@/components/ui/button';

/** Two steps: nothing leaves on the first click. */
export function SendStatementButton({ patientId, recipient }: { patientId: string; recipient: string }) {
    const [confirming, setConfirming] = useState(false);
    const [busy, setBusy] = useState(false);
    const [result, setResult] = useState<SendStatementResult | null>(null);
    const send = async () => {
        setBusy(true);
        setResult(await sendPatientStatement(patientId).catch(() => ({ ok: false as const, message: 'Não foi possível enviar o extrato.' })));
        setBusy(false);
        setConfirming(false);
    };
    return <div className="space-y-2">
        {!confirming ? <Button type="button" size="sm" onClick={() => { setResult(null); setConfirming(true); }}>Enviar por WhatsApp</Button>
            : <div className="flex flex-wrap items-center gap-2 ds-type-label">
                <span className="text-foreground">Enviar datas e valores em aberto para {recipient}?</span>
                <Button type="button" size="sm" disabled={busy} onClick={send}>{busy ? 'Enviando…' : 'Confirmar envio'}</Button>
                <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => setConfirming(false)}>Cancelar</Button>
            </div>}
        {result && (result.ok
            ? result.mode === 'crm' ? <p role="status" className="ds-type-label text-foreground">Extrato enviado.</p>
                : <p role="status" className="ds-type-label text-foreground">{result.notice} <a className="text-primary underline" href={result.url} target="_blank" rel="noreferrer">Abrir WhatsApp</a></p>
            : <p role="alert" className="ds-type-label text-destructive-readable">{result.message}</p>)}
    </div>;
}
