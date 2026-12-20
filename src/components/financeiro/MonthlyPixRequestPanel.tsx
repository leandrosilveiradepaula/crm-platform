'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { ThemeSelect } from '@/components/ui/theme/ThemeComponents';
import { formatPrice } from '@/config/scheduling';
import type { PixRecipientProfile } from '@/config/payment';
import {
    cancelMonthlyPixRequest, createMonthlyPixRequest, registerMonthlyPixCode,
} from '@/app/(dashboard)/financeiro/saldos/actions';
import type { MonthlyBillingPixRequest } from '@/services/MonthlyBillingPreviewService';
import { usePermissions } from '@/hooks/usePermissions';

const STATUS: Record<MonthlyBillingPixRequest['status'], string> = {
    awaiting_code: 'Aguardando código Pix do banco', ready: 'Código validado; aguardando envio',
    sent: 'Mensagem enviada; pagamento ainda aberto', manual_pending: 'Envio manual aguardando confirmação do operador',
    needs_review: 'Envio precisa de conferência', paid: 'Crédito conferido pelo Financeiro', cancelled: 'Solicitação encerrada',
};

export function MonthlyPixRequestPanel({ patientId, listedIds = [], appointmentIds = [], totalCents, request, profiles }: {
    patientId: string; listedIds?: string[]; appointmentIds?: string[]; totalCents: number | null;
    request: MonthlyBillingPixRequest | null; profiles: PixRecipientProfile[];
}) {
    const router = useRouter();
    const { can } = usePermissions();
    const [profileId, setProfileId] = useState(profiles[0]?.id ?? '');
    const [payload, setPayload] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);
    if (!can('billing:confirm')) return null;
    if (!request && (totalCents === null || profiles.length === 0)) return null;

    const create = async () => {
        setBusy(true); setError(null);
        try {
            const result = await createMonthlyPixRequest(patientId, listedIds, appointmentIds, totalCents, profileId);
            if (!result.success) { setError(result.error); return; }
            setPayload('');
            router.refresh();
        } catch { setError('Não foi possível abrir a solicitação. Atualize o saldo e tente novamente.'); }
        finally { setBusy(false); }
    };
    const register = async () => {
        if (!request) return;
        setBusy(true); setError(null);
        try {
            const result = await registerMonthlyPixCode(request.id, payload);
            if (!result.success) { setError(result.error); return; }
            toast.success('Código Pix validado e vinculado à cobrança.');
            setPayload('');
            router.refresh();
        } catch { setError('Não foi possível registrar o código. Confira o saldo e atualize a solicitação.'); }
        finally { setBusy(false); }
    };
    const cancel = async () => {
        if (!request) return;
        setBusy(true); setError(null);
        try {
            const result = await cancelMonthlyPixRequest(request.id);
            if (!result.success) { setError(result.error); return; }
            router.refresh();
        } catch { setError('Não foi possível encerrar a solicitação. Atualize a fila.'); }
        finally { setBusy(false); }
    };

    return <section className="mt-3 space-y-3 rounded-[var(--radius-control)] border border-border bg-surface-subtle p-3" aria-label="Solicitação de Pix bancário">
        {!request ? <>
            <div>
                <h3 className="ds-type-body font-semibold text-foreground">Solicitar Pix pelo banco</h3>
                <p className="mt-1 ds-type-label text-muted-foreground">Abre uma tarefa persistente para o Financeiro. O valor é revalidado antes de vincular um código.</p>
            </div>
            <div className="space-y-1">
                <Label htmlFor={`bank-pix-profile-${patientId}`}>Conta recebedora</Label>
                <ThemeSelect id={`bank-pix-profile-${patientId}`} value={profileId} onChange={(event) => setProfileId(event.target.value)} className="h-10 w-full">
                    {profiles.map((profile) => <option key={profile.id} value={profile.id}>
                        {[profile.institution, profile.nickname || 'Conta', profile.name].filter(Boolean).join(' · ')}
                    </option>)}
                </ThemeSelect>
            </div>
            <Button type="button" variant="outline" size="sm" disabled={busy || !profileId} onClick={() => void create()}>
                {busy ? 'Abrindo solicitação…' : `Pedir código ao banco · ${formatPrice((totalCents ?? 0) / 100)}`}
            </Button>
        </> : <>
            <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                    <h3 className="ds-type-body font-semibold text-foreground">Solicitação Pix bancário</h3>
                    <p role="status" className="mt-1 ds-type-label text-muted-foreground">{STATUS[request.status]} · {formatPrice(request.amountCents / 100)} · vencimento {request.dueOn}</p>
                </div>
                <span className="ds-type-label text-muted-foreground">{request.recipientSnapshot.institution || request.recipientSnapshot.nickname || 'Conta recebedora'}</span>
            </div>
            <p className="ds-type-label text-muted-foreground">Favorecido: {request.recipientSnapshot.name} · Cidade: {request.recipientSnapshot.city}</p>
            {request.staleSnapshot && <div role="alert" className="space-y-2 rounded-[var(--radius-control)] border border-warning bg-warning-subtle p-3 ds-type-label">
                <p>O saldo mudou ou precisa de revisão desde a solicitação. Não cole um código bancário aqui. Encerre esta demanda e abra outra depois de atualizar e revisar o saldo.</p>
                <Button type="button" size="sm" variant="outline" disabled={busy || request.status !== 'awaiting_code'} onClick={() => void cancel()}>
                    Encerrar solicitação desatualizada
                </Button>
            </div>}
            {request.status === 'awaiting_code' && !request.staleSnapshot && <div className="space-y-2">
                <Label htmlFor={`bank-pix-payload-${request.id}`}>Pix copia e cola fornecido pelo banco</Label>
                <Textarea id={`bank-pix-payload-${request.id}`} value={payload} maxLength={512} rows={4}
                    onChange={(event) => setPayload(event.target.value)} placeholder="Cole o código Pix estático com valor fixo" />
                <p className="ds-type-label text-muted-foreground">Até 512 caracteres. Códigos dinâmicos, valores ou recebedores divergentes serão recusados.</p>
                <Button type="button" size="sm" disabled={busy || !payload.trim()} onClick={() => void register()}>
                    {busy ? 'Validando e registrando…' : 'Validar código e preparar QR'}
                </Button>
            </div>}
        </>}
        {error && <p role="alert" className="ds-type-label text-destructive-readable">{error}</p>}
    </section>;
}
