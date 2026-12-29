'use client';

import Link from 'next/link';
import { Check, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Button } from '@/components/ui/button';
import { alertAge, type AlertView } from '@/config/alerts';

/** The alerts of the person as cards with "Abrir" and "Tratado": the bell panel and Hoje show the same cards. */
export function AlertCards({ alerts, busy, onHandle, onOpen }: {
    alerts: AlertView[];
    busy: string | null;
    onHandle: (id: string) => void;
    onOpen?: () => void;
}) {
    return (
        <>
            {alerts.map((alert) => (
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
                            <Button asChild size="sm" variant="outline"><Link href={alert.href} onClick={onOpen}>Abrir</Link></Button>
                        )}
                        <Button type="button" size="sm" variant="ghost" disabled={busy === alert.id} onClick={() => onHandle(alert.id)}>
                            {busy === alert.id ? <Loader2 aria-hidden="true" className="size-4 animate-spin" /> : <Check aria-hidden="true" className="size-4" />} Tratado
                        </Button>
                    </div>
                </article>
            ))}
        </>
    );
}
