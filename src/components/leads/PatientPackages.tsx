'use client';

import { useEffect, useState } from 'react';
import { getPackageCatalog, listPatientPackages, sellPackage } from '@/app/(dashboard)/financeiro/pacotes/actions';
import { PackageSaleCard } from '@/components/financeiro/PackageSaleCard';
import { Button } from '@/components/ui/button';
import { formatPrice } from '@/config/scheduling';
import { usePermissions } from '@/hooks/usePermissions';
import type { PackageCatalogItem } from '@/config/patient-packages';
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
    const [catalog, setCatalog] = useState<PackageCatalogItem[]>([]);
    const [label, setLabel] = useState('');
    const [amount, setAmount] = useState('');

    useEffect(() => {
        let active = true;
        getPackageCatalog().then((result) => { if (active && result.success) setCatalog(result.items); }).catch(() => undefined);
        return () => { active = false; };
    }, []);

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
        setBusy(true);
        setError(null);
        setNotice(null);
        const result = await sellPackage(leadId, label, amount)
            .catch(() => ({ success: false as const, error: 'Não foi possível vender o pacote.' }));
        setBusy(false);
        if (!result.success) { setError(result.error); return; }
        setLabel('');
        setAmount('');
        setNotice('Pacote registrado. Envie o Pix ao paciente: o crédito só vale depois da conferência no extrato.');
        setVersion((current) => current + 1);
    };

    return <section aria-label="Pacotes de sessões" className="space-y-2">
        <h4 className="ds-type-label font-semibold text-foreground">Pacotes de sessões</h4>
        {can('billing:confirm') && <form onSubmit={submit} className="space-y-2 rounded-[var(--radius-control)] border border-border bg-card p-3 ds-type-label">
            {catalog.length > 0 && <label className="block">Pacote do catálogo
                <select className={fieldClass} value="" onChange={(event) => {
                    const item = catalog[Number(event.target.value)];
                    if (item) { setLabel(item.label); setAmount((item.amountCents / 100).toFixed(2).replace('.', ',')); }
                }}>
                    <option value="">Escolher do catálogo…</option>
                    {catalog.map((item, index) => <option key={item.label} value={index}>{item.label} · {formatPrice(item.amountCents / 100)}</option>)}
                </select>
            </label>}
            <div className="grid gap-2 sm:grid-cols-[1fr_9rem_auto] sm:items-end">
                <label>Nome do pacote<input name="label" required maxLength={80} placeholder="Pacote de 10 sessões" className={fieldClass} value={label} onChange={(event) => setLabel(event.target.value)} /></label>
                <label>Valor (R$)<input name="amount" required inputMode="decimal" maxLength={10} placeholder="0,00" className={fieldClass} value={amount} onChange={(event) => setAmount(event.target.value)} /></label>
                <Button type="submit" size="sm" disabled={busy}>{busy ? 'Registrando…' : 'Vender pacote'}</Button>
            </div>
        </form>}
        {error && <p role="alert" className="ds-type-label text-destructive-readable">{error}</p>}
        {notice && <p role="status" className="ds-type-label text-foreground">{notice}</p>}
        {sales && !sales.length && <p className="ds-type-label text-muted-foreground">Nenhum pacote vendido a este paciente.</p>}
        {sales && sales.length > 0 && <ul aria-label="Pacotes do paciente" className="space-y-2">
            {sales.map((sale) => <PackageSaleCard key={sale.id} sale={sale} />)}
        </ul>}
    </section>;
}
