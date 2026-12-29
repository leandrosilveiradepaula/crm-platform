'use client';

import { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { toast } from 'sonner';
import { Bell } from 'lucide-react';
import { handleAlert, loadAlertCenter } from '@/app/(dashboard)/alert-actions';
import { ALERT_KINDS_LISTED_ON_TODAY, type AlertView } from '@/config/alerts';
import { AlertCards } from '@/components/layout/AlertCards';

const POLL_MS = 60_000;

/**
 * "Alertas esperando" on Hoje: the same alerts as the bell, from the same table. The ones Hoje already lists in its
 * own blocks (conversations to answer, misses, closed agenda, surveys) are not repeated here.
 */
export function TodayAlerts() {
    const router = useRouter();
    const [alerts, setAlerts] = useState<AlertView[]>([]);
    const [busy, setBusy] = useState<string | null>(null);

    const refresh = useCallback(async () => {
        if (document.visibilityState !== 'visible') return;
        try {
            const mine = await loadAlertCenter();
            setAlerts(mine.alerts.filter((alert) => !ALERT_KINDS_LISTED_ON_TODAY.includes(alert.kind)));
        } catch {
            // Keep the last list.
        }
    }, []);

    useEffect(() => {
        const first = window.setTimeout(refresh, 0);
        const timer = window.setInterval(refresh, POLL_MS);
        return () => { window.clearTimeout(first); window.clearInterval(timer); };
    }, [refresh]);

    const done = async (id: string) => {
        setBusy(id);
        const result = await handleAlert(id).catch(() => ({ success: false as const, error: 'Não foi possível dar baixa.' }));
        setBusy(null);
        if (!result.success) toast.error(result.error);
        await refresh();
        router.refresh();
    };

    if (alerts.length === 0) return null;
    return (
        <section aria-labelledby="today-alerts-title" className="mb-4 space-y-2 rounded-[var(--radius-panel)] border border-border bg-surface-raised p-4" data-qa-region="today-alerts">
            <h2 id="today-alerts-title" className="flex items-center gap-2 ds-type-body font-semibold text-foreground">
                <Bell aria-hidden="true" className="h-4 w-4 text-primary" /> Alertas esperando
            </h2>
            <div className="space-y-2"><AlertCards alerts={alerts} busy={busy} onHandle={done} /></div>
        </section>
    );
}
