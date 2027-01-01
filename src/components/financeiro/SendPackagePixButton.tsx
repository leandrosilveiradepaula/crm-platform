'use client';

import { useState } from 'react';
import { sendPackagePix, type SendPackagePixResult } from '@/app/(dashboard)/financeiro/pacotes/actions';
import { Button } from '@/components/ui/button';
import { usePermissions } from '@/hooks/usePermissions';

/** Two steps: nothing leaves on the first click. The message carries the Pix; it never confirms payment. */
export function SendPackagePixButton({ saleId, patientName }: { saleId: string; patientName: string }) {
    const { can } = usePermissions();
    const [confirming, setConfirming] = useState(false);
    const [busy, setBusy] = useState(false);
    const [result, setResult] = useState<SendPackagePixResult | null>(null);
    if (!can('billing:confirm')) return null;
    const send = async () => {
        setBusy(true);
        setResult(await sendPackagePix(saleId).catch(() => ({ ok: false as const, message: 'Não foi possível enviar o Pix do pacote.' })));
        setBusy(false);
        setConfirming(false);
    };
    return <div className="space-y-2">
        {!confirming ? <Button type="button" variant="outline" size="sm" onClick={() => { setResult(null); setConfirming(true); }}>Enviar Pix por WhatsApp</Button>
            : <div className="flex flex-wrap items-center gap-2 ds-type-label">
                <span className="text-foreground">Enviar o Pix deste pacote a quem paga por {patientName}?</span>
                <Button type="button" size="sm" disabled={busy} onClick={() => void send()}>{busy ? 'Enviando…' : 'Confirmar envio'}</Button>
                <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => setConfirming(false)}>Cancelar</Button>
            </div>}
        {result && (result.ok
            ? result.mode === 'crm' ? <p role="status" className="ds-type-label text-foreground">Pix enviado. O crédito só vale depois da conferência no extrato.</p>
                : <p role="status" className="ds-type-label text-foreground">{result.notice} <a className="text-primary underline" href={result.url} target="_blank" rel="noreferrer">Abrir WhatsApp</a></p>
            : <p role="alert" className="ds-type-label text-destructive-readable">{result.message}</p>)}
    </div>;
}
