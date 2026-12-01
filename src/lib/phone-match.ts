/**
 * Telling whether two phone numbers belong to the same person, whatever way
 * they were typed or delivered. Pure helpers; the services query with them.
 *
 * Brazilian numbers compare by area code (DDD) plus the last eight digits:
 * with or without the country code, the trunk zero, punctuation or the
 * mobile "9" in front. WhatsApp itself delivers some Brazilian mobiles
 * without that 9 (`55 11 8888-7777` for `(11) 98888-7777`), so a lead typed
 * by the team and the same person writing on WhatsApp still match.
 */

const digitsOf = (value: string | null | undefined): string => (value || '').replace(/\D/g, '');

/** Comparison key of a phone number, or null when it has too few digits to compare. */
export function phoneMatchKey(value: string | null | undefined): string | null {
    let digits = digitsOf(value).replace(/^0+/, '');
    if (/^55\d{10,11}$/.test(digits)) digits = digits.slice(2);
    if (/^\d{10,11}$/.test(digits)) return `br:${digits.slice(0, 2)}${digits.slice(-8)}`;
    return digits.length >= 8 ? `intl:${digits}` : null;
}

export function samePhone(a: string | null | undefined, b: string | null | undefined): boolean {
    const key = phoneMatchKey(a);
    return key !== null && key === phoneMatchKey(b);
}

/**
 * Last four digits of the number: every stored format of the same phone
 * contains them in a row, so a database search on them finds all candidates,
 * which `samePhone` then confirms.
 */
export function phoneSearchFragment(value: string | null | undefined): string | null {
    return phoneMatchKey(value) ? digitsOf(value).slice(-4) : null;
}
