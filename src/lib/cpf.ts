/** Punctuated CPF or CNPJ, so a spreadsheet keeps its leading zeros; anything else comes back as typed. */
export function formatTaxId(value: string): string {
    const text = value.trim();
    if (!/^[\d./\-\s]+$/.test(text)) return text;
    const digits = text.replace(/\D/g, '');
    if (digits.length === 11) return digits.replace(/^(\d{3})(\d{3})(\d{3})(\d{2})$/, '$1.$2.$3-$4');
    if (digits.length === 14) return digits.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, '$1.$2.$3/$4-$5');
    return text;
}

/** A Brazilian CPF with both check digits right. Accepts the formatted or the plain number. */
export function isValidCpf(value: string | null | undefined): boolean {
    const text = (value ?? '').trim();
    if (!/^[\d.\-\s]+$/.test(text)) return false;
    const digits = text.replace(/\D/g, '');
    if (digits.length !== 11 || /^(\d)\1{10}$/.test(digits)) return false;
    const checkDigit = (length: number) => {
        let sum = 0;
        for (let index = 0; index < length; index += 1) sum += Number(digits[index]) * (length + 1 - index);
        return ((sum * 10) % 11) % 10;
    };
    return checkDigit(9) === Number(digits[9]) && checkDigit(10) === Number(digits[10]);
}
