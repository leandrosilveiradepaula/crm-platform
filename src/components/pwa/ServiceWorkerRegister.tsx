'use client';

import { useEffect } from 'react';

/** Registers the service worker of the installable CRM (alerts on the phone). */
export function ServiceWorkerRegister() {
    useEffect(() => {
        if (!('serviceWorker' in navigator) || !window.isSecureContext) return;
        navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => undefined);
    }, []);
    return null;
}
