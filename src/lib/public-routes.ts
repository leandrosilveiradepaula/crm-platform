export const PUBLIC_PATHS = new Set([
    '/login',
    // Privacy policy: Meta asks for a public URL to publish the WhatsApp app.
    '/privacidade',
    '/auth/callback',
    '/api/auth/logout',
    '/api/proposals/sign',
    // Provider webhooks authenticate each delivery by signature, and the
    // scheduler by its secret, not by session.
    '/api/webhooks/whatsapp',
    '/api/webhooks/evolution',
    '/api/cron/appointment-reminders',
    '/api/cron/lead-inactivity',
    // Site chat: the embed script; the chat page and its API check the chat key.
    '/webchat.js',
]);

export const PUBLIC_PATTERNS = [
    /^\/proposals\/public\/[a-f0-9]{16,32}$/i,
    /^\/portal\/[a-f0-9]{32}$/i,
    // Patient satisfaction survey: the random token in the link opens one survey.
    /^\/pesquisa\/[a-f0-9]{32}$/,
    /^\/api\/proposals\/public\/[a-f0-9]{16,32}$/i,
    /^\/chat\/[a-f0-9]{24}$/,
    // Painel da TV: the random token of the link opens the panel of one clinic, read-only.
    /^\/tv\/[a-f0-9]{48}$/,
    /^\/api\/webchat\/[a-f0-9]{24}$/,
];

export function isPublicRoute(pathname: string) {
    return PUBLIC_PATHS.has(pathname) || PUBLIC_PATTERNS.some((pattern) => pattern.test(pathname));
}
