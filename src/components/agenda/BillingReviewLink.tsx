'use client';

import Link from 'next/link';
import { Wallet } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { usePermissions } from '@/hooks/usePermissions';

export function BillingReviewLink() {
    const { can } = usePermissions();
    if (!can('billing:view')) return null;
    return <Button asChild variant="outline" size="sm"><Link href="/financeiro/revisao"><Wallet className="h-4 w-4" /> Revisão financeira</Link></Button>;
}
