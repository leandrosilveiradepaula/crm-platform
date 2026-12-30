/**
 * Two-step sign-in: names, limits and the texts people read. Pure data shared
 * by the server, the screens and the tests.
 */
export const MFA_ISSUER = 'CRM Platform';
/** The half-finished sign-in (password accepted, code not yet) lives this long. */
export const MFA_PENDING_TTL_SECONDS = 5 * 60;
/** The enrollment shown in Configurações stays valid this long. */
export const MFA_ENROLLMENT_TTL_SECONDS = 10 * 60;
export const MFA_PENDING_COOKIE = 'crm_mfa_pending';
export const MFA_RECOVERY_CODE_COUNT = 8;

export const MFA_MESSAGES = {
    expired: 'A verificação expirou. Entre de novo com e-mail e senha.',
    wrongCode: 'Código incorreto. Confira o aplicativo e tente de novo.',
    wrongPassword: 'A senha não confere.',
    unavailable: 'A verificação em duas etapas não está disponível agora. Fale com o responsável pelo contrato.',
    notReady: 'A chave de proteção do sistema não está configurada. Fale com o responsável pelo contrato antes de ativar.',
    required: 'A clínica exige a verificação em duas etapas. Não é possível desativá-la.',
    alreadyOn: 'A verificação em duas etapas já está ativa.',
    notOn: 'A verificação em duas etapas não está ativa.',
} as const;

export type MfaLoginStep = 'none' | 'verify' | 'enroll' | 'unavailable';

/** What the login form receives after the password was accepted but the session is not open yet. */
export type LoginResult =
    | { error: string }
    | { mfa: 'verify' }
    | { mfa: 'enroll'; qr: string; secret: string };

export interface MfaOverview {
    enrolled: boolean;
    /** The clinic requires every person to use it. */
    required: boolean;
    recoveryCodesLeft: number;
    /** The sealing key is configured, so enrollment and enforcement work. */
    ready: boolean;
    /** The person may turn the clinic requirement on or off. */
    canManagePolicy: boolean;
}
