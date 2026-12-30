'use client';

import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { usePermissions } from '@/hooks/usePermissions';

/** A private payment is only settled against the bank statement; this is the way there. */
export function StatementSettlementLink({ label = 'Dar baixa pelo extrato', className }: { label?: string; className?: string }) {
    const { can } = usePermissions();
    if (!can('billing:confirm')) return null;
    return <Button asChild type="button" size="sm" variant="outline" className={className}>
        <Link href="/financeiro/conciliacao">{label}</Link>
    </Button>;
}
