/**
 * New password links. An administrator issues one for a team member; the
 * person opens it, chooses a password and the link is spent. Pure rules shared
 * by the server, the page and the tests. Token hashing lives in
 * `src/lib/reset-token.ts` (server only).
 */
export const RESET_LINK_HOURS = 24;
export const RESET_TOKEN_PATTERN = /^[0-9a-f]{64}$/;
export const PASSWORD_LIMITS = { min: 8, max: 72 } as const;

export const RESET_MESSAGES = {
    invalidLink: 'Este link não é mais válido. Peça um novo ao administrador da clínica.',
    weakPassword: 'Essa senha não segue as regras de segurança. Use letras maiúsculas, minúsculas, números e símbolos.',
    unavailable: 'Não foi possível trocar a senha agora. Tente de novo em instantes.',
    done: 'Senha trocada. Entre com a nova senha.',
} as const;

/** What is wrong with a new password, in Portuguese, or null when it is acceptable. */
export function passwordProblem(password: unknown, confirmation?: unknown): string | null {
    if (typeof password !== 'string' || !password) return 'Escreva a nova senha.';
    if (password.length < PASSWORD_LIMITS.min) return `A senha precisa ter pelo menos ${PASSWORD_LIMITS.min} caracteres.`;
    if (password.length > PASSWORD_LIMITS.max) return `A senha pode ter até ${PASSWORD_LIMITS.max} caracteres.`;
    if (confirmation !== undefined && confirmation !== password) return 'A confirmação não é igual à senha.';
    return null;
}

/** Messages that mean the password was refused by Supabase Auth's own rules. */
export function isWeakPasswordMessage(message: string | undefined | null): boolean {
    return /weak|password|characters|pwned|leaked/i.test(message || '');
}
