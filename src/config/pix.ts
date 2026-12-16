export type PixRecipient = { key: string; name: string; city: string };
export const BANK_PIX_PAYLOAD_LIMIT = 512;

export type ParsedStaticPix = {
    amountCents: number;
    txid: string;
    key: string;
    merchantName: string;
    merchantCity: string;
};

function tlv(id: string, value: string): string {
    const byteLength = new TextEncoder().encode(value).length;
    if (byteLength > 99) throw new Error('PIX_FIELD_TOO_LONG');
    return `${id}${String(byteLength).padStart(2, '0')}${value}`;
}

function crc16Ccitt(value: string): string {
    let crc = 0xffff;
    for (const byte of new TextEncoder().encode(value)) {
        crc ^= byte << 8;
        for (let bit = 0; bit < 8; bit += 1) {
            crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
        }
    }
    return crc.toString(16).toUpperCase().padStart(4, '0');
}

function parseTlvFields(value: string): Map<string, string> | null {
    const bytes = new TextEncoder().encode(value);
    const decoder = new TextDecoder('utf-8', { fatal: true });
    const fields = new Map<string, string>();
    let cursor = 0;
    while (cursor < bytes.length) {
        if (cursor + 4 > bytes.length) return null;
        const id = String.fromCharCode(bytes[cursor], bytes[cursor + 1]);
        const size = String.fromCharCode(bytes[cursor + 2], bytes[cursor + 3]);
        if (!/^\d{2}$/.test(id) || !/^\d{2}$/.test(size) || fields.has(id)) return null;
        const length = Number(size);
        const start = cursor + 4;
        const end = start + length;
        if (end > bytes.length) return null;
        try { fields.set(id, decoder.decode(bytes.subarray(start, end))); } catch { return null; }
        cursor = end;
    }
    return cursor === bytes.length ? fields : null;
}

function normalizedMerchant(value: string): string {
    return value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase().replace(/[^A-Z0-9]/g, '');
}

function normalizedPixKey(value: string): string {
    const trimmed = value.trim();
    if (trimmed.includes('@')) return trimmed.toLocaleLowerCase('pt-BR');
    if (/^[\d()./\-+\s]+$/.test(trimmed)) return trimmed.replace(/\D/g, '');
    return trimmed.toLocaleLowerCase('pt-BR');
}

/**
 * Parses only a bounded, static BRL Pix BR Code. It performs no network or
 * QR-decoding operation and rejects dynamic payment URLs and duplicate TLVs.
 */
export function validateStaticBankPixPayload(input: {
    payload: unknown;
    expectedAmountCents: number;
    expectedRecipient: PixRecipient;
}): ParsedStaticPix {
    const payload = typeof input.payload === 'string' ? input.payload.trim() : '';
    const payloadBytes = new TextEncoder().encode(payload);
    if (!payload || payload.length > BANK_PIX_PAYLOAD_LIMIT || payloadBytes.length > BANK_PIX_PAYLOAD_LIMIT || payload.length < 40
        || payloadBytes.some((byte) => byte < 0x20 || byte === 0x7f) || !Number.isSafeInteger(input.expectedAmountCents)
        || input.expectedAmountCents < 1) throw new Error('INVALID_PIX_PAYLOAD');
    if (payload.slice(-8, -4) !== '6304') throw new Error('INVALID_PIX_CRC');
    const crcInput = payload.slice(0, -4);
    if (crc16Ccitt(crcInput) !== payload.slice(-4).toUpperCase()) throw new Error('INVALID_PIX_CRC');
    const fields = parseTlvFields(payload.slice(0, -8));
    if (!fields || fields.get('00') !== '01' || fields.get('01') !== '11') throw new Error('DYNAMIC_PIX_NOT_SUPPORTED');
    if (fields.has('25')) throw new Error('DYNAMIC_PIX_NOT_SUPPORTED');
    if (fields.get('52') !== '0000' || fields.get('53') !== '986' || fields.get('58') !== 'BR') {
        throw new Error('PIX_CURRENCY_OR_COUNTRY_MISMATCH');
    }
    const amount = fields.get('54');
    if (!amount || !/^(?:0|[1-9]\d{0,8})\.\d{2}$/.test(amount)) throw new Error('PIX_FIXED_AMOUNT_REQUIRED');
    const amountCents = Number(amount.replace('.', ''));
    if (!Number.isSafeInteger(amountCents) || amountCents !== input.expectedAmountCents) throw new Error('PIX_AMOUNT_MISMATCH');
    const merchantAccount = fields.get('26');
    const accountFields = merchantAccount ? parseTlvFields(merchantAccount) : null;
    const key = accountFields?.get('01') ?? '';
    if (!accountFields || accountFields.get('00') !== 'BR.GOV.BCB.PIX' || !key
        || normalizedPixKey(key) !== normalizedPixKey(input.expectedRecipient.key)) throw new Error('PIX_RECIPIENT_KEY_MISMATCH');
    const merchantName = fields.get('59') ?? '';
    const merchantCity = fields.get('60') ?? '';
    if (!merchantName || !merchantCity || normalizedMerchant(merchantName) !== normalizedMerchant(input.expectedRecipient.name)) {
        throw new Error('PIX_RECIPIENT_NAME_MISMATCH');
    }
    if (normalizedMerchant(merchantCity) !== normalizedMerchant(input.expectedRecipient.city)) {
        throw new Error('PIX_RECIPIENT_CITY_MISMATCH');
    }
    const txid = parseTlvFields(fields.get('62') ?? '')?.get('05') ?? '';
    if (!/^(?:[A-Za-z0-9]{1,25}|\*{3})$/.test(txid)) throw new Error('PIX_TXID_INVALID');
    return { amountCents, txid, key, merchantName, merchantCity };
}

/** Builds the BCB EMV Pix payload for a fixed-value, patient-initiated payment. */
export function buildPixPayload(input: {
    recipient: PixRecipient;
    amountCents: number;
    txid: string;
}): string {
    const key = input.recipient.key.trim();
    const name = input.recipient.name.trim();
    const city = input.recipient.city.trim();
    if (!key || new TextEncoder().encode(key).length > 77 || !name || !city
        || !Number.isSafeInteger(input.amountCents) || input.amountCents < 1
        || !/^[A-Za-z0-9]{1,25}$/.test(input.txid)) {
        throw new Error('INVALID_PIX_CHARGE');
    }

    const merchantAccount = tlv('00', 'BR.GOV.BCB.PIX') + tlv('01', key);
    const additionalData = tlv('05', input.txid);
    const body = tlv('00', '01') + tlv('01', '11') + tlv('26', merchantAccount)
        + tlv('52', '0000') + tlv('53', '986') + tlv('54', (input.amountCents / 100).toFixed(2))
        + tlv('58', 'BR') + tlv('59', name) + tlv('60', city) + tlv('62', additionalData) + '6304';
    return `${body}${crc16Ccitt(body)}`;
}
