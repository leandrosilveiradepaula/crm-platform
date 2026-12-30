'use client';

import { useEffect, useState } from 'react';
import { Gauge } from 'lucide-react';
import { getPlanOverview, type PlanOverview } from '@/app/(dashboard)/settings/actions';
import { Badge } from '@/components/ui/badge';

const STATUS_LABEL = { trial: 'Em teste', active: 'Ativo', canceled: 'Encerrado' } as const;
const day = (iso: string) => new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'America/Sao_Paulo' });

function Meter({ label, used, limit, note }: { label: string; used: number; limit: number | null; note?: string }) {
    const percent = limit && limit > 0 ? Math.min(100, Math.round((used / limit) * 100)) : 0;
    const full = limit !== null && used >= limit;
    return (
        <div className="space-y-1.5">
            <div className="flex items-baseline justify-between gap-3">
                <span className="ds-type-label font-semibold text-foreground">{label}</span>
                <span className="ds-type-body text-muted-foreground">
                    {used}{limit === null ? ' (sem limite)' : ` de ${limit}`}
                </span>
            </div>
            {limit !== null && (
                <div role="progressbar" aria-label={label} aria-valuemin={0} aria-valuemax={limit} aria-valuenow={Math.min(used, limit)}
                    className="h-2 overflow-hidden rounded-full bg-muted">
                    <div className={`h-full rounded-full ${full ? 'bg-warning' : 'bg-primary'}`} style={{ width: `${percent}%` }} />
                </div>
            )}
            {note && <p className="ds-type-body text-muted-foreground">{note}</p>}
        </div>
    );
}

/** Equipe → plano da clínica e uso do mês, só para leitura. Mudar de plano é pedido a quem opera a plataforma. */
export function PlanUsageCard() {
    const [plan, setPlan] = useState<PlanOverview | null>(null);
    const [failed, setFailed] = useState(false);

    useEffect(() => {
        let alive = true;
        getPlanOverview().then((result) => {
            if (!alive) return;
            if (result.success) setPlan(result.plan); else setFailed(true);
        }).catch(() => { if (alive) setFailed(true); });
        return () => { alive = false; };
    }, []);

    if (failed) return null;
    if (!plan) return <div role="status" aria-label="Carregando o plano" className="h-24 animate-pulse rounded-[var(--radius-panel)] bg-muted" />;

    const { limits, usage } = plan;
    return (
        <section className="space-y-4 rounded-[var(--radius-panel)] border border-border bg-card p-5" aria-labelledby="plan-usage-title">
            <div className="flex flex-wrap items-center gap-3">
                <div className="rounded-[var(--radius-panel)] bg-primary/10 p-2.5"><Gauge className="h-5 w-5 text-primary" aria-hidden="true" /></div>
                <div className="min-w-0 flex-1">
                    <h3 id="plan-usage-title" className="ds-type-section-title text-foreground">Plano e uso do mês</h3>
                    <p className="ds-type-body text-muted-foreground">
                        {plan.hasPlan ? <>Plano <strong className="text-foreground">{plan.planName}</strong>.</> : 'Esta clínica não tem limites definidos.'}
                        {plan.status === 'trial' && plan.trialEndsAt ? ` O teste vai até ${day(plan.trialEndsAt)}.` : ''}
                        {plan.status === 'active' && plan.periodEndsAt ? ` Período pago até ${day(plan.periodEndsAt)}.` : ''}
                    </p>
                </div>
                {plan.status && <Badge variant="outline">{STATUS_LABEL[plan.status]}</Badge>}
            </div>
            <div className="grid gap-4 md:grid-cols-3">
                <Meter label="Pessoas com acesso" used={usage.users + usage.pendingInvitations} limit={limits.users}
                    note={usage.pendingInvitations ? `${usage.users} ativas e ${usage.pendingInvitations} convites pendentes.` : undefined} />
                <Meter label="Mensagens de WhatsApp no mês" used={usage.whatsappMessages} limit={limits.whatsappMessages} />
                <Meter label="Usos de IA no mês" used={usage.aiCalls} limit={limits.aiCalls} />
            </div>
            <p className="ds-type-body text-muted-foreground">Para mudar de plano, fale com o responsável pelo contrato.</p>
        </section>
    );
}
