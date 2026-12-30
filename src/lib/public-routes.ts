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
    '/api/cron/agenda-alerts',
    '/api/cron/monthly-pix-issuance',
    '/api/cron/professional-payouts',
    // Uptime check (no data) and the operator's job status (secret in the header).
    '/api/health',
    '/api/ops/status',
    // Installable app: the service worker and the manifest are fetched by the
    // browser outside the session (the manifest shows the organization only
    // with a session cookie); the app icons carry nothing private.
    '/sw.js',
    '/app.webmanifest',
    // Site chat: the embed script; the chat page and its API check the chat key.
    '/webchat.js',
]);

export const PUBLIC_PATTERNS = [
    /^\/proposals\/public\/[a-f0-9]{16,32}$/i,
    /^\/portal\/[a-f0-9]{32}$/i,
    // Patient satisfaction survey: the random token in the link opens one survey.
    /^\/pesquisa\/[a-f0-9]{32}$/,
    // New password link issued by an administrator: the 256-bit token opens one reset page.
    /^\/redefinir-senha\/[a-f0-9]{64}$/,
    /^\/api\/proposals\/public\/[a-f0-9]{16,32}$/i,
    /^\/chat\/[a-f0-9]{24}$/,
    // Painel da TV: the random token of the link opens the panel of one clinic, read-only.
    /^\/tv\/[a-f0-9]{48}$/,
    /^\/api\/webchat\/[a-f0-9]{24}$/,
    /^\/app-icon\/(?:default|[0-9a-f-]{36})\/(?:180|192|512|maskable)$/,
];

export function isPublicRoute(pathname: string) {
    return PUBLIC_PATHS.has(pathname) || PUBLIC_PATTERNS.some((pattern) => pattern.test(pathname));
}
