export type PixRecipient = { key: string; name: string; city: string };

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
