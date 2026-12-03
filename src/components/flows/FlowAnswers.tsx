'use client';

import { useEffect, useState } from 'react';
import { Workflow } from 'lucide-react';
import type { ServiceFlowSummary } from '@/config/service-flow-runtime';

/**
 * The Fluxo de atendimento of a conversation or record: the current step and
 * the answers the assistant recorded. Shows nothing when there is no flow.
 */
export function FlowAnswers({ load, reloadKey }: { load: () => Promise<ServiceFlowSummary | null>; reloadKey: string }) {
    const [state, setState] = useState<{ key: string; summary: ServiceFlowSummary | null } | null>(null);
    useEffect(() => {
        let alive = true;
        load().then((summary) => { if (alive) setState({ key: reloadKey, summary }); }).catch(() => { if (alive) setState({ key: reloadKey, summary: null }); });
        return () => { alive = false; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [reloadKey]);
    const summary = state?.key === reloadKey ? state.summary : null;
    if (!summary || summary.route === 'team' || (!summary.flowName && !summary.answers.length)) return null;
    return (
        <section aria-labelledby={`flow-answers-${reloadKey}`} className="space-y-2" data-qa-region="flow-answers">
            <h3 id={`flow-answers-${reloadKey}`} className="flex items-center gap-1.5 ds-type-label font-semibold uppercase tracking-wide text-muted-foreground">
                <Workflow aria-hidden="true" className="size-3.5" />{summary.flowName || 'Fluxo de atendimento'}
            </h3>
            <p className="ds-type-label text-foreground">
                {summary.status === 'active' && summary.stepTitle
                    ? <>Etapa {summary.position} de {summary.total}: <strong className="font-semibold">{summary.stepTitle}</strong></>
                    : 'Fluxo concluído.'}
            </p>
            {summary.answers.length > 0 && (
                <dl className="space-y-1.5 rounded-[var(--radius-control)] border border-border bg-surface-subtle p-2">
                    {summary.answers.map((answer, index) => (
                        <div key={`${answer.label}-${index}`} className="ds-type-label">
                            <dt className="text-muted-foreground">{answer.label}</dt>
                            <dd className="whitespace-pre-line font-medium text-foreground [overflow-wrap:anywhere]">{answer.value}</dd>
                        </div>
                    ))}
                </dl>
            )}
        </section>
    );
}
