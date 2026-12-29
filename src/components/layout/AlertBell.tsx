'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { toast } from 'sonner';
import { Bell, Check, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { handleAlert, loadAlertCenter, markAlertsSeen } from '@/app/(dashboard)/alert-actions';
import { alertAge, type AlertView } from '@/config/alerts';
import { AgendaAlertsPanel } from '@/components/agenda/AgendaAlertsPanel';

/** How often the bell asks the server while the page is open and visible. */
const ALERT_POLL_MS = 60_000;

/**
 * The alert center bell: a counter of what is waiting for this person and a panel with "Abrir" and
 * "Tratado". One person of the target profile handles an alert and it disappears for everyone.
 * `bar` is the phone header, `rail` the computer menu.
 */
export function AlertBell({ variant }: { variant: 'bar' | 'rail' }) {
    const [alerts, setAlerts] = useState<AlertView[] | null>(null);
    const [open, setOpen] = useState(false);
    const [busy, setBusy] = useState<string | null>(null);
    const trigger = useRef<HTMLButtonElement>(null);

    const refresh = useCallback(async (): Promise<AlertView[] | null> => {
        // The phone bar and the computer rail both mount; only the one on screen asks.
        if (document.visibilityState !== 'visible' || !trigger.current || trigger.current.offsetParent === null) return null;
        try {
            const mine = await loadAlertCenter();
            setAlerts(mine.alerts);
            return mine.alerts;
        } catch {
            // Keep the last list: a failed check must not blank the counter.
            return null;
        }
    }, []);

    useEffect(() => {
        const first = window.setTimeout(refresh, 0);
        const timer = window.setInterval(refresh, ALERT_POLL_MS);
        const onVisible = () => { void refresh(); };
        document.addEventListener('visibilitychange', onVisible);
        window.addEventListener('focus', onVisible);
        return () => {
            window.clearTimeout(first);
            window.clearInterval(timer);
            document.removeEventListener('visibilitychange', onVisible);
            window.removeEventListener('focus', onVisible);
        };
    }, [refresh]);

    function toggle(next: boolean) {
        setOpen(next);
        if (!next) return;
        void refresh().then(async (latest) => {
            const fresh = (latest || alerts || []).filter((alert) => !alert.seen).map((alert) => alert.id);
            if (fresh.length > 0) await markAlertsSeen(fresh).catch(() => undefined);
        });
    }

    async function done(id: string) {
        setBusy(id);
        const result = await handleAlert(id).catch(() => ({ success: false as const, error: 'Não foi possível dar baixa.' }));
        setBusy(null);
        if (!result.success) toast.error(result.error);
        await refresh();
    }

    const count = alerts?.length ?? 0;
    const urgent = (alerts || []).some((alert) => alert.severity === 'urgent');
    const label = count > 0 ? `Alertas: ${count} esperando` : 'Alertas: nenhum esperando';

    return (
        <>
            <Button ref={trigger} type="button" variant="ghost" size="icon" aria-label={label} title="Alertas" onClick={() => toggle(true)}
                className={cn('relative', variant === 'rail' && 'size-9')}>
                <Bell className="size-5" aria-hidden="true" />
                {count > 0 && (
                    <span aria-hidden="true" className={cn('absolute -right-0.5 -top-0.5 flex min-w-4 items-center justify-center rounded-full px-1 text-metadata-ui font-semibold leading-4 text-white',
                        urgent ? 'bg-destructive' : 'bg-primary')}>{count > 9 ? '9+' : count}</span>
                )}
            </Button>
            <Sheet open={open} onOpenChange={toggle}>
                <SheetContent side="right" className="w-full gap-0 overflow-y-auto p-0 sm:max-w-md" data-qa-region="alert-center">
                    <SheetHeader className="border-b border-border p-4">
                        <SheetTitle>Alertas</SheetTitle>
                        <SheetDescription>O que está esperando por você. Quando alguém trata, some para todos.</SheetDescription>
                    </SheetHeader>
                    <div className="space-y-2 p-4">
                        {/* Hidden by the panel itself when the clinic turned the phone alerts off. */}
                        <div className="pb-2"><AgendaAlertsPanel scope="center" /></div>
                        {!alerts ? (
                            <p role="status" className="flex items-center gap-2 text-metadata-ui text-muted-foreground"><Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" /> Carregando...</p>
                        ) : alerts.length === 0 ? (
                            <p className="rounded-[var(--radius-control)] border border-dashed border-border p-4 text-center text-metadata-ui text-muted-foreground">Nada esperando por você agora.</p>
                        ) : alerts.map((alert) => (
                            <article key={alert.id} className={cn('space-y-2 rounded-[var(--radius-control)] border p-3',
                                alert.severity === 'urgent' ? 'border-destructive/50 bg-destructive/5' : 'border-border bg-card')}>
                                <div className="flex items-start justify-between gap-2">
                                    <h3 className="ds-type-body font-semibold text-foreground">{alert.title}</h3>
                                    <span className="shrink-0 text-metadata-ui text-muted-foreground">{alertAge(alert.createdAt)}</span>
                                </div>
                                {alert.patient && <p className="ds-type-body text-foreground">{alert.patient}</p>}
                                {alert.body && <p className="text-metadata-ui text-muted-foreground">{alert.body}</p>}
                                {alert.escalated && <p className="text-metadata-ui font-medium text-warning-readable">Passou do prazo: a gerência também foi avisada.</p>}
                                <div className="flex flex-wrap gap-2">
                                    {alert.href && (
                                        <Button asChild size="sm" variant="outline"><Link href={alert.href} onClick={() => setOpen(false)}>Abrir</Link></Button>
                                    )}
                                    <Button type="button" size="sm" variant="ghost" disabled={busy === alert.id} onClick={() => done(alert.id)}>
                                        {busy === alert.id ? <Loader2 aria-hidden="true" className="size-4 animate-spin" /> : <Check aria-hidden="true" className="size-4" />} Tratado
                                    </Button>
                                </div>
                            </article>
                        ))}
                    </div>
                </SheetContent>
            </Sheet>
        </>
    );
}
