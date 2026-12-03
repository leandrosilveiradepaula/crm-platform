'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { WAITING_ALERT_TEXT, newlyWaiting, type InboxConversation } from '@/config/service-inbox';

const STORAGE_KEY = 'crm.reception.waiting-alert';

function readEnabled(): boolean {
    try { return window.localStorage.getItem(STORAGE_KEY) !== 'off'; } catch { return true; }
}

/** Two soft tones; no file to load and nothing played before a click on the page. */
function chime() {
    try {
        const Context = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (!Context) return;
        const audio = new Context();
        [0, 0.18].forEach((offset, index) => {
            const tone = audio.createOscillator();
            const gain = audio.createGain();
            tone.frequency.value = index ? 880 : 660;
            gain.gain.setValueAtTime(0.0001, audio.currentTime + offset);
            gain.gain.exponentialRampToValueAtTime(0.2, audio.currentTime + offset + 0.02);
            gain.gain.exponentialRampToValueAtTime(0.0001, audio.currentTime + offset + 0.25);
            tone.connect(gain).connect(audio.destination);
            tone.start(audio.currentTime + offset);
            tone.stop(audio.currentTime + offset + 0.3);
        });
        window.setTimeout(() => void audio.close().catch(() => undefined), 1000);
    } catch { /* sound is a convenience */ }
}

/**
 * Sound (and, when the tab is in the background and the browser allows it, a
 * notification without the name or the message) when a conversation starts
 * waiting for the reception. Per device, on by default.
 */
export function useWaitingAlert(conversations: readonly InboxConversation[], userId: string | null, active: boolean) {
    const [enabled, setEnabled] = useState(true);
    const known = useRef<Set<string> | null>(null);

    useEffect(() => {
        const timer = window.setTimeout(() => setEnabled(readEnabled()), 0);
        return () => window.clearTimeout(timer);
    }, []);

    useEffect(() => {
        const fresh = newlyWaiting(known.current ?? new Set(), conversations, userId);
        const first = known.current === null;
        known.current = new Set(conversations.filter((item) => item.status !== 'closed' && item.handledBy === 'human').map((item) => item.id));
        if (first || !active || !enabled || !fresh.length) return;
        chime();
        if (document.hidden && 'Notification' in window && Notification.permission === 'granted') {
            try { new Notification(WAITING_ALERT_TEXT.title, { body: WAITING_ALERT_TEXT.body, tag: 'crm-waiting' }); } catch { /* not supported here */ }
        }
    }, [conversations, userId, active, enabled]);

    const toggle = useCallback(() => {
        const next = !enabled;
        setEnabled(next);
        try { window.localStorage.setItem(STORAGE_KEY, next ? 'on' : 'off'); } catch { /* per-device convenience */ }
        if (next) {
            chime();
            if ('Notification' in window && Notification.permission === 'default') void Notification.requestPermission().catch(() => undefined);
        }
    }, [enabled]);

    return { enabled, toggle };
}
