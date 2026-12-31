/**
 * Prepaid session package: an amount the patient pays in advance by Pix. Finance confirms it with the bank
 * statement; only then does the amount become credit of the patient, which reduces the next charges. The
 * package does not count sessions and carries no discount: it is credit in reais with a name.
 */
import { parseAmountCents } from '@/config/payment';

export const PACKAGE_LABEL_MAX = 80;
export const PACKAGE_MIN_CENTS = 100;
export const PACKAGE_MAX_CENTS = 10_000_000;
/** A patient may wait for payment of this many packages at once. */
export const PACKAGE_MAX_OPEN = 5;

export type PackageSaleStatus = 'open' | 'paid' | 'canceled';
export const PACKAGE_STATUS_LABELS: Record<PackageSaleStatus, string> = {
    open: 'Aguardando pagamento', paid: 'Pago', canceled: 'Cancelado',
};

export type PackageSaleInput = { label: string; amountCents: number };

/** Name and amount typed by the team ("Pacote de 10 sessões", "900,00"); the message is shown as is. */
export function parsePackageSale(input: { label: unknown; amount: unknown }): { ok: true; value: PackageSaleInput } | { ok: false; error: string } {
    const label = typeof input.label === 'string' ? input.label.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim() : '';
    if (!label || label.length > PACKAGE_LABEL_MAX) return { ok: false, error: `Escreva o nome do pacote, com até ${PACKAGE_LABEL_MAX} caracteres.` };
    const amountCents = typeof input.amount === 'string' ? parseAmountCents(input.amount.trim()) : 0;
    if (amountCents < PACKAGE_MIN_CENTS || amountCents > PACKAGE_MAX_CENTS) {
        return { ok: false, error: 'Informe o valor do pacote em reais, de R$ 1,00 a R$ 100.000,00.' };
    }
    return { ok: true, value: { label, amountCents } };
}
