/**
 * Limits on failed sign-ins and link redemptions. Pure data shared by the
 * server and its tests; the counters live in `auth_attempts`.
 */
export interface AuthLimit { max: number; windowSeconds: number; lockSeconds: number }

export const AUTH_LIMITS = {
    // Five wrong passwords for one e-mail in 15 minutes lock that e-mail for 15 minutes.
    'login:email': { max: 5, windowSeconds: 15 * 60, lockSeconds: 15 * 60 },
    // Twenty failures from one address (many e-mails tried) lock the address for 15 minutes.
    'login:ip': { max: 20, windowSeconds: 15 * 60, lockSeconds: 15 * 60 },
    // Wrong or expired new password links.
    'reset:ip': { max: 10, windowSeconds: 15 * 60, lockSeconds: 30 * 60 },
    // Wrong second-step codes (or passwords asked again in Configurações), per person and per address.
    'mfa:user': { max: 5, windowSeconds: 15 * 60, lockSeconds: 15 * 60 },
    'mfa:ip': { max: 20, windowSeconds: 15 * 60, lockSeconds: 15 * 60 },
    // Wrong current passwords typed to change the password in Configurações, per person and per address.
    'password:user': { max: 5, windowSeconds: 15 * 60, lockSeconds: 15 * 60 },
    'password:ip': { max: 20, windowSeconds: 15 * 60, lockSeconds: 15 * 60 },
    // Wrong or used invitation links.
    'invite:ip': { max: 10, windowSeconds: 15 * 60, lockSeconds: 30 * 60 },
} as const satisfies Record<string, AuthLimit>;

export type AuthBucket = keyof typeof AUTH_LIMITS;

/** The same text for a locked e-mail, a locked address and an unknown account. */
export const AUTH_LOCKED_MESSAGE = 'Muitas tentativas. Aguarde alguns minutos e tente de novo.';
export const AUTH_SUSPENDED_MESSAGE = 'O acesso desta clínica está suspenso. Fale com o responsável pelo contrato.';

/** Rows older than this and not locked are removed. */
export const AUTH_ATTEMPT_RETENTION_DAYS = 2;
