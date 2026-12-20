'use client';

import { Button } from '@/components/ui/button';
import {
    Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle,
} from '@/components/ui/dialog';

/** Undoing an attendance that was already charged has a financial consequence; say it first (REQ-25, REQ-26). */
export function UndoAttendanceDialog({ charge, onClose, onConfirm }: {
    charge: 'open' | 'paid' | null; onClose: () => void; onConfirm: () => void;
}) {
    return <Dialog open={charge !== null} onOpenChange={(open) => { if (!open) onClose(); }}>
        <DialogContent>
            <DialogHeader>
                <DialogTitle>Desfazer a presença</DialogTitle>
                <DialogDescription>
                    {charge === 'paid'
                        ? 'Esta consulta já foi paga. A cobrança vai para a revisão do Financeiro.'
                        : 'Esta consulta está numa cobrança em aberto. Vamos cancelar a cobrança e refazer sem ela. O Pix novo precisa ser enviado ao paciente.'}
                </DialogDescription>
            </DialogHeader>
            <DialogFooter>
                <Button type="button" variant="outline" onClick={onClose}>Voltar</Button>
                <Button type="button" onClick={onConfirm}>{charge === 'paid' ? 'Desfazer e enviar para revisão' : 'Desfazer e refazer cobrança'}</Button>
            </DialogFooter>
        </DialogContent>
    </Dialog>;
}
