'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Button } from '@/components/ui/button';
import { issueMonthlyPixCharge } from '@/app/(dashboard)/financeiro/saldos/actions';
import { usePermissions } from '@/hooks/usePermissions';

export function IssueMonthlyPixButton({ patientId, appointmentIds, totalCents }: {
    patientId: string; appointmentIds: string[]; totalCents: number;
}) {
    const router = useRouter();
    const { can } = usePermissions();
    const [saving, setSaving] = useState(false);
    const [error, setError] = useState<string | null>(null);
    if (!can('billing:confirm')) return null;

    const issue = async () => {
        setSaving(true);
        setError(null);
        try {
            const result = await issueMonthlyPixCharge(patientId, appointmentIds, totalCents);
            if (!result.success) { setError(result.error); return; }
            router.refresh();
        } catch {
            setError('Não foi possível gerar o Pix. Atualize o relatório e tente novamente.');
        } finally {
            setSaving(false);
        }
    };

    return <div className="mt-3 space-y-2">
        <Button type="button" disabled={saving} onClick={() => void issue()}>
            {saving ? 'Preparando Pix…' : 'Gerar Pix para enviar'}
        </Button>
        {error && <p role="alert" className="ds-type-label text-destructive-readable">{error}</p>}
    </div>;
}
