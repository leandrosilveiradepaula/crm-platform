import { toast } from 'sonner';

/** A charge replaced by what was just done is issued again; staff must send the new code. */
export function announceRebuild({ rebuilt, pending, unavailable }: { rebuilt: number; pending: number; unavailable?: boolean }) {
    if (rebuilt) toast.warning('A cobrança do que continua em aberto foi refeita. Envie o novo Pix ao paciente.');
    if (pending) toast.warning('Há cobrança substituída para refazer. Confira em Cobranças.');
    if (unavailable) toast.warning('Não foi possível conferir se há cobranças para refazer. Confira em Cobranças.');
}
