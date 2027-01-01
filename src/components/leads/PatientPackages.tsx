'use client';

import { useEffect, useState } from 'react';
import { listPatientPackages, sellPackage } from '@/app/(dashboard)/financeiro/pacotes/actions';
import { PackageSaleCard } from '@/components/financeiro/PackageSaleCard';
import { Button } from '@/components/ui/button';
import { usePermissions } from '@/hooks/usePermissions';
import type { PackageSale } from '@/services/PatientPackageService';

const fieldClass = 'mt-1 block w-full rounded-[var(--radius-control)] border border-input bg-background px-3 py-2 text-foreground';

/** Prepaid packages of the patient, on the financial tab of the record. Selling needs the confirmation permission. */
export function PatientPackages({ leadId }: { leadId: string }) {
    const { can } = usePermissions();
    const [sales, setSales] = useState<PackageSale[] | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [notice, setNotice] = useState<string | null>(null);

    const [version, setVersion] = useState(0);

    useEffect(() => {
        let active = true;
        listPatientPackages(leadId)
            .catch(() => ({ success: false as const, error: 'Não foi possível carregar os pacotes do paciente.' }))
            .then((result) => {
                if (!active) return;
                if (result.success) { setSales(result.sales); setError(null); } else setError(result.error);
            });
        return () => { active = false; };
    }, [leadId, version]);

    const submit = async (event: React.FormEvent<HTMLFormElement>) => {
        event.preventDefault();
        const form = event.currentTarget;
        const data = new FormData(form);
        setBusy(true);
        setError(null);
        setNotice(null);
        const result = await sellPackage(leadId, String(data.get('label') ?? ''), String(data.get('amount') ?? ''))
            .catch(() => ({ success: false as const, error: 'Não foi possível vender o pacote.' }));
        setBusy(false);
        if (!result.success) { setError(result.error); return; }
        form.reset();
        setNotice('Pacote registrado. Envie o Pix ao paciente: o crédito só vale depois da conferência no extrato.');
        setVersion((current) => current + 1);
    };

    return <section aria-label="Pacotes de sessões" className="space-y-2">
        <h4 className="ds-type-label font-semibold text-foreground">Pacotes de sessões</h4>
        {can('billing:confirm') && <form onSubmit={submit} className="grid gap-2 rounded-[var(--radius-control)] border border-border bg-card p-3 ds-type-label sm:grid-cols-[1fr_9rem_auto] sm:items-end">
            <label>Nome do pacote<input name="label" required maxLength={80} placeholder="Pacote de 10 sessões" className={fieldClass} /></label>
            <label>Valor (R$)<input name="amount" required inputMode="decimal" maxLength={10} placeholder="0,00" className={fieldClass} /></label>
            <Button type="submit" size="sm" disabled={busy}>{busy ? 'Registrando…' : 'Vender pacote'}</Button>
        </form>}
        {error && <p role="alert" className="ds-type-label text-destructive-readable">{error}</p>}
        {notice && <p role="status" className="ds-type-label text-foreground">{notice}</p>}
        {sales && !sales.length && <p className="ds-type-label text-muted-foreground">Nenhum pacote vendido a este paciente.</p>}
        {sales && sales.length > 0 && <ul aria-label="Pacotes do paciente" className="space-y-2">
            {sales.map((sale) => <PackageSaleCard key={sale.id} sale={sale} />)}
        </ul>}
    </section>;
}
