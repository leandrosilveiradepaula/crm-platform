/** Digits for a wa.me link; Brazilian numbers without country code get 55. */
export function whatsappDigits(phone: string | null | undefined): string | null {
    const digits = (phone || '').replace(/\D/g, '');
    if (digits.length < 10) return null;
    return digits.length <= 11 ? `55${digits}` : digits;
}
