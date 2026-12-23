'use client';

import { useState } from 'react';
import { getRefundReceiptUrl } from '@/app/(dashboard)/financeiro/revisao/actions';

/** Opens the receipt of one refund installment through a short-lived link. */
export function RefundReceiptLink({ installmentId }: { installmentId: string }) {
    const [failed, setFailed] = useState(false);
    const open = async () => {
        const url = await getRefundReceiptUrl(installmentId).catch(() => null);
        if (url) window.open(url, '_blank', 'noopener,noreferrer'); else setFailed(true);
    };
    return <>
        <button type="button" onClick={() => void open()} className="underline underline-offset-2">Ver comprovante</button>
        {failed && <span role="alert" className="ml-2 text-destructive-readable">Não foi possível abrir.</span>}
    </>;
}
