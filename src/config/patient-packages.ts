/**
 * Prepaid session package: an amount the patient pays in advance by Pix. Finance confirms it with the bank
 * statement; only then does the amount become credit of the patient, which reduces the next charges. The
 * package does not count sessions and carries no discount: it is credit in reais with a name.
 */
import { parseAmountCents } from '@/config/payment';
import { firstNameOf } from '@/config/whatsapp';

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

function cleanLabel(value: unknown): string {
    return typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim() : '';
}

const amountInRange = (cents: number) => Number.isSafeInteger(cents) && cents >= PACKAGE_MIN_CENTS && cents <= PACKAGE_MAX_CENTS;

/** Name and amount typed by the team ("Pacote de 10 sessões", "900,00"); the message is shown as is. */
export function parsePackageSale(input: { label: unknown; amount: unknown }): { ok: true; value: PackageSaleInput } | { ok: false; error: string } {
    const label = cleanLabel(input.label);
    if (!label || label.length > PACKAGE_LABEL_MAX) return { ok: false, error: `Escreva o nome do pacote, com até ${PACKAGE_LABEL_MAX} caracteres.` };
    const amountCents = typeof input.amount === 'string' ? parseAmountCents(input.amount.trim()) : 0;
    if (!amountInRange(amountCents)) {
        return { ok: false, error: 'Informe o valor do pacote em reais, de R$ 1,00 a R$ 100.000,00.' };
    }
    return { ok: true, value: { label, amountCents } };
}

/**
 * Catalog of the packages the clinic sells: a name and a fixed amount each, kept in the organization settings.
 * It only fills in the sale form; the sale itself is still checked like a typed one.
 */
export const PACKAGE_CATALOG_KEY = 'package_catalog';
export const PACKAGE_CATALOG_MAX = 20;
export type PackageCatalogItem = { label: string; amountCents: number };

/** What is stored: anything malformed, repeated or out of range is dropped instead of shown. */
export function sanitizePackageCatalog(value: unknown): PackageCatalogItem[] {
    const list = value && typeof value === 'object' ? (value as { items?: unknown }).items : null;
    if (!Array.isArray(list)) return [];
    const seen = new Set<string>();
    const items: PackageCatalogItem[] = [];
    for (const entry of list) {
        if (!entry || typeof entry !== 'object') continue;
        const label = cleanLabel((entry as { label?: unknown }).label);
        const cents = (entry as { amountCents?: unknown }).amountCents;
        if (!label || label.length > PACKAGE_LABEL_MAX || typeof cents !== 'number' || !amountInRange(cents) || seen.has(label.toLowerCase())) continue;
        seen.add(label.toLowerCase());
        items.push({ label, amountCents: cents });
        if (items.length >= PACKAGE_CATALOG_MAX) break;
    }
    return items;
}

/** The catalog as typed on the screen (name and amount in reais). An empty list clears it. */
export function parsePackageCatalog(input: unknown): { ok: true; items: PackageCatalogItem[] } | { ok: false; error: string } {
    if (!Array.isArray(input)) return { ok: false, error: 'Confira os pacotes do catálogo.' };
    if (input.length > PACKAGE_CATALOG_MAX) return { ok: false, error: `O catálogo aceita até ${PACKAGE_CATALOG_MAX} pacotes.` };
    const seen = new Set<string>();
    const items: PackageCatalogItem[] = [];
    for (const entry of input) {
        const parsed = parsePackageSale({ label: (entry as { label?: unknown } | null)?.label, amount: (entry as { amount?: unknown } | null)?.amount });
        if (!parsed.ok) return parsed;
        if (seen.has(parsed.value.label.toLowerCase())) return { ok: false, error: `Há dois pacotes com o nome "${parsed.value.label}".` };
        seen.add(parsed.value.label.toLowerCase());
        items.push(parsed.value);
    }
    return { ok: true, items };
}

const brl = (cents: number) => new Intl.NumberFormat('pt-BR', { style: 'currency', currency: 'BRL' }).format(cents / 100);

/** WhatsApp text with the Pix of a package. Sending it never confirms payment; the statement does. */
export function packagePixText(sale: { label: string; amountCents: number; pixPayload: string },
    contact: { name: string; patientName: string; forGuardian: boolean }): string {
    const patient = contact.forGuardian ? firstNameOf(contact.patientName) : '';
    return [
        `Olá, ${firstNameOf(contact.name) || 'tudo bem'}!`,
        `Segue o Pix do pacote "${sale.label}"${patient ? ` de ${patient}` : ''}, no valor de ${brl(sale.amountCents)}.`,
        'Pix copia e cola:',
        sale.pixPayload,
        'Depois do pagamento, envie o comprovante nesta conversa. O crédito do pacote só vale depois que o Financeiro conferir o valor no extrato bancário.',
    ].join('\n\n');
}
