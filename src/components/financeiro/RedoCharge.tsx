'use client';

import { useState } from 'react';
import { Button } from '@/components/ui/button';
import {
    Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';
import type { PixRecipientProfile } from '@/config/payment';
import { usePermissions } from '@/hooks/usePermissions';
import type { MonthlyBillingPreviewPatient } from '@/services/MonthlyBillingPreviewService';
import { BillingSelection } from './BillingSelection';

/** Opens the same selection for a patient who already has a Pix out. */
export function RedoCharge({ patient, timeZone, pixRecipientReady, profiles }: {
    patient: MonthlyBillingPreviewPatient; timeZone: string; pixRecipientReady: boolean; profiles: PixRecipientProfile[];
}) {
    const { can } = usePermissions();
    const [open, setOpen] = useState(false);
    if (!can('billing:confirm') || patient.pixRequest) return null;
    return <>
        <Button type="button" variant="outline" className="mt-3" onClick={() => setOpen(true)}>Refazer cobrança</Button>
        <Dialog open={open} onOpenChange={setOpen}>
            <DialogContent className="max-h-[85vh] overflow-y-auto">
                <DialogHeader>
                    <DialogTitle>Refazer cobrança de {patient.patientName}</DialogTitle>
                    <DialogDescription>Escolha as consultas do novo Pix. O Pix atual passa a Substituído quando as duas cobranças têm consultas em comum.</DialogDescription>
                </DialogHeader>
                <BillingSelection key={patient.items.map((item) => item.appointmentId).join()}
                    patient={patient} timeZone={timeZone} pixRecipientReady={pixRecipientReady} profiles={profiles} />
            </DialogContent>
        </Dialog>
    </>;
}
