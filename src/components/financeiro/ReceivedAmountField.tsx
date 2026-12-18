'use client';

import { Input } from '@/components/ui/input';

/** Asked only when the appointment has no recorded price. */
export function ReceivedAmountField({ id, value, onChange }: { id: string; value: string; onChange: (value: string) => void }) {
    return <label htmlFor={`received-${id}`} className="grid w-full min-w-0 gap-1 ds-type-label text-foreground">Valor recebido, conferido no extrato (R$)
        <Input id={`received-${id}`} className="h-10" inputMode="decimal" value={value} placeholder="0,00" onChange={(event) => onChange(event.target.value)} />
    </label>;
}
