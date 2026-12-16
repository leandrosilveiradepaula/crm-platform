'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { formatPrice } from '@/config/scheduling';
import { registerMonthlyPixReminderCode } from '@/app/(dashboard)/financeiro/saldos/actions';
import type { ReminderReviewItem } from '@/services/MonthlyPixLifecycleService';

export function MonthlyPixReminderReview({ items }: { items: ReminderReviewItem[] }) {
    const router = useRouter();
    const [payloads, setPayloads] = useState<Record<string, string>>({});
    const [busy, setBusy] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    if (!items.length) return null;
    const register = async (id: string) => {
        setBusy(id); setError(null);
        try {
            const result = await registerMonthlyPixReminderCode(id, payloads[id] || '');
            if (!result.ok) { setError(result.message); return; }
            setPayloads((value) => ({ ...value, [id]: '' }));
            router.refresh();
        } catch { setError('Não foi possível registrar o código Pix. Atualize e tente novamente.'); }
        finally { setBusy(null); }
    };
    return <section className="mb-6 space-y-3 rounded-[var(--radius-panel)] border border-warning bg-warning-subtle p-4">
        <div><h2 className="ds-type-section-title font-semibold text-foreground">Lembretes Pix em revisão</h2>
            <p className="mt-1 ds-type-label text-muted-foreground">Gere um código estático novo no banco para cada cobrança e cole o código abaixo. O CRM valida valor e favorecido; o código antigo não será reutilizado. O cron só envia dentro da janela WhatsApp de 24 horas.</p></div>
        {error && <p role="alert" className="ds-type-label text-destructive-readable">{error}</p>}
        {items.map((item) => <article key={item.id} className="space-y-2 rounded-[var(--radius-control)] border border-border bg-card p-3">
            <p className="ds-type-label font-medium text-foreground">{item.patientName} · {formatPrice(item.amountCents / 100)} · vence {item.dueOn}</p>
            <p className="ds-type-label text-muted-foreground">{item.detail || 'Aguardando código Pix novo do Financeiro.'}</p>
            <Label htmlFor={`reminder-pix-${item.id}`}>Pix copia e cola novo, emitido pelo banco</Label>
            <Textarea id={`reminder-pix-${item.id}`} value={payloads[item.id] || ''} maxLength={512} rows={3}
                onChange={(event) => setPayloads((value) => ({ ...value, [item.id]: event.target.value }))} />
            <Button type="button" size="sm" disabled={busy !== null || !payloads[item.id]?.trim()} onClick={() => void register(item.id)}>
                {busy === item.id ? 'Validando…' : 'Validar e liberar envio no cron'}
            </Button>
        </article>)}
    </section>;
}
