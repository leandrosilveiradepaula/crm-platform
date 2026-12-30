// Fixture actions for component-only QA; no session, database or server action.
const qr = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="192" height="192"><rect width="192" height="192" fill="white"/><rect x="16" y="16" width="64" height="64" fill="black"/></svg>');
const codes = ['AB2CD-3EF4G', 'HJ5KL-6MN7P', 'QR8ST-9UV2W', 'XY3ZA-4BC5D', 'EF6GH-7JK8L', 'MN9PQ-2RS3T', 'UV4WX-5YZ6A', 'BC7DE-8FG9H'];
const wanted = new URLSearchParams(location.search).get('case') ?? 'off';
let enrolled = wanted === 'on' || wanted === 'required';
let required = wanted === 'required';

export async function getMfaOverview() {
    if (wanted === 'error') throw new Error('unavailable');
    return { enrolled, required, recoveryCodesLeft: 8, ready: wanted !== 'notready', canManagePolicy: wanted !== 'member' };
}
export async function startMfaEnrollment(password: string) {
    return password === 'senha-certa' ? { success: true as const, token: 'token', qr, secret: 'JBSWY3DPEHPK3PXP' } : { success: false as const, error: 'A senha não confere.' };
}
export async function confirmMfaEnrollment(_token: string, code: string) {
    if (code !== '123456') return { success: false as const, error: 'Código incorreto. Confira o aplicativo e tente de novo.' };
    enrolled = true;
    return { success: true as const, recoveryCodes: codes };
}
export async function disableMfa() { enrolled = false; return { success: true as const }; }
export async function regenerateRecoveryCodes() { return { success: true as const, recoveryCodes: codes }; }
export async function setMfaPolicy(next: boolean) { required = next; return { success: true as const }; }
