/*
 * Service worker of the installable CRM (Adicionar à tela inicial).
 * It only shows the agenda alerts and opens the right screen when one is
 * tapped. Nothing is cached: the CRM always reads fresh data from the server.
 */
self.addEventListener('install', () => self.skipWaiting());

const HOME = '/minha-agenda';
// Only a path of this app: "/" followed by something other than "/" or a backslash (no "//host", no "/\host").
const safePath = (value) => (typeof value === 'string' && /^\/(?![/\\])/.test(value) ? value : HOME);
// Whatever the path says, the address must stay on this origin.
function sameOriginUrl(path) {
    try {
        const url = new URL(safePath(path), self.location.origin);
        if (url.origin === self.location.origin) return url.href;
    } catch { /* falls back below */ }
    return new URL(HOME, self.location.origin).href;
}
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

self.addEventListener('push', (event) => {
    let data = {};
    try { data = event.data ? event.data.json() : {}; } catch { data = { body: event.data ? event.data.text() : '' }; }
    const title = typeof data.title === 'string' && data.title ? data.title : 'Agenda';
    const url = safePath(data.url);
    event.waitUntil(self.registration.showNotification(title, {
        body: typeof data.body === 'string' ? data.body : '',
        tag: typeof data.tag === 'string' ? data.tag : undefined,
        icon: typeof data.icon === 'string' && data.icon.startsWith('/app-icon/') ? data.icon : '/app-icon/default/192',
        data: { url },
    }));
});

self.addEventListener('notificationclick', (event) => {
    event.notification.close();
    const url = sameOriginUrl(event.notification.data && event.notification.data.url);
    event.waitUntil((async () => {
        const windows = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
        for (const client of windows) {
            if (new URL(client.url).origin === self.location.origin && 'focus' in client) {
                await client.focus();
                if ('navigate' in client) await client.navigate(url).catch(() => undefined);
                return;
            }
        }
        await self.clients.openWindow(url);
    })());
});

// A phone that renewed its push address sends the new one to the CRM.
self.addEventListener('pushsubscriptionchange', (event) => {
    event.waitUntil((async () => {
        const old = event.oldSubscription;
        const options = old && old.options ? old.options : null;
        if (!options) return;
        const subscription = await self.registration.pushManager.subscribe(options);
        await fetch('/api/push/renew', {
            method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ old: old ? old.endpoint : null, subscription: subscription.toJSON() }),
        }).catch(() => undefined);
    })());
});
