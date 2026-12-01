'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { CalendarCheck, CalendarClock, CalendarPlus, Check, ChevronRight, ExternalLink } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { getInboxLeadProfile, type InboxLeadProfile } from '@/app/(dashboard)/atendimento/actions';
import { leadStageKeyFor, type LeadFunnel } from '@/config/lead-funnel';
import { formatAppointmentShort, stagePhase } from '@/config/journey-board';
import { INBOX_CHANNEL_LABELS, type InboxConversation } from '@/config/service-inbox';

const initials = (value?: string | null) =>
    (value || '').split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase() || '?';

interface ContactPanelProps {
    conversation: InboxConversation;
    funnel: LeadFunnel;
    onSchedule: () => void;
}

/**
 * The person's card beside the conversation: who they are, where they are in
 * the journey and the next step, so the team never leaves the conversation
 * to find out.
 */
export function ContactPanel({ conversation, funnel, onSchedule }: ContactPanelProps) {
    const lead = conversation.lead;
    const [profile, setProfile] = useState<{ leadId: string; data: InboxLeadProfile | null; at: number } | null>(null);
    const leadId = lead?.id ?? null;

    useEffect(() => {
        if (!leadId) return;
        let alive = true;
        getInboxLeadProfile(leadId)
            .then((result) => { if (alive) setProfile({ leadId, data: result.success ? result.data ?? null : null, at: Date.now() }); })
            .catch(() => { if (alive) setProfile({ leadId, data: null, at: Date.now() }); });
        return () => { alive = false; };
    }, [leadId]);

    const data = profile?.leadId === leadId ? profile.data : null;
    const loading = Boolean(leadId) && profile?.leadId !== leadId;
    const currentKey = lead ? leadStageKeyFor(funnel, lead.status) : null;
    const current = funnel.stages.find((stage) => stage.key === currentKey) || null;
    const path = funnel.stages.filter((stage) => {
        const phase = stagePhase(stage);
        return phase === 'arrival' || phase === 'care';
    });
    const currentIndex = path.findIndex((stage) => stage.key === currentKey);
    const appointment = data?.nextAppointment ?? null;
    const now = profile?.at ?? 0;

    const facts: Array<[string, string | null]> = [
        ['Origem', data ? [data.source, data.campaign].filter(Boolean).join(' · ') || null : null],
        ['Unidade', data?.unit ?? null],
        ['Interesse', data?.interest ?? null],
    ];

    return (
        <div className="flex min-h-0 flex-col gap-4 overflow-y-auto p-4" data-qa-region="contact-panel">
            <div className="flex flex-col items-center gap-2 text-center">
                <span aria-hidden="true" className="flex size-14 items-center justify-center rounded-full bg-primary/10 ds-type-section-title font-semibold text-primary">{initials(conversation.contactName)}</span>
                <div className="min-w-0">
                    <p className="ds-type-section-title font-semibold text-foreground [overflow-wrap:anywhere]">{conversation.contactName}</p>
                    <p className="ds-type-label text-muted-foreground [overflow-wrap:anywhere]">{[INBOX_CHANNEL_LABELS[conversation.channel], conversation.contactPhone].filter(Boolean).join(' · ')}</p>
                    <p className="mt-1 ds-type-label text-muted-foreground">Responsável: <strong className="font-semibold text-foreground">{conversation.assignedName || data?.ownerName || 'ninguém'}</strong></p>
                </div>
            </div>

            {!lead ? (
                <p className="rounded-[var(--radius-control)] border border-dashed border-border p-3 text-center ds-type-label text-muted-foreground">
                    Esta conversa ainda não tem ficha na jornada.
                </p>
            ) : (
                <>
                    <section aria-labelledby="contact-next-step" className="space-y-2 rounded-[var(--radius-control)] border border-primary/30 bg-primary/5 p-3">
                        <h3 id="contact-next-step" className="ds-type-label font-semibold uppercase tracking-wide text-muted-foreground">Próximo passo</h3>
                        {appointment ? (
                            <p className="flex items-start gap-2 ds-type-body font-medium text-foreground">
                                {appointment.contactConfirmed ? <CalendarCheck aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-success-readable" /> : <CalendarClock aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-primary" />}
                                <span>
                                    {`${appointment.serviceName}, ${formatAppointmentShort(appointment.start, data?.timeZone || 'America/Sao_Paulo', now)}`}
                                    <span className="block ds-type-label font-normal text-muted-foreground">{`com ${appointment.professionalName}${appointment.contactConfirmed ? ' · confirmou' : ''}`}</span>
                                </span>
                            </p>
                        ) : (
                            <p className="flex items-center gap-1.5 ds-type-body font-medium text-foreground">
                                <ChevronRight aria-hidden="true" className="h-4 w-4 shrink-0 text-primary" />
                                {current?.nextStep || 'Seguir a conversa'}
                            </p>
                        )}
                        <Button type="button" size="sm" className="w-full" onClick={onSchedule}>
                            <CalendarPlus className="h-4 w-4" /> {appointment ? 'Ver ou remarcar' : 'Agendar'}
                        </Button>
                    </section>

                    <section aria-labelledby="contact-journey" className="space-y-2">
                        <h3 id="contact-journey" className="ds-type-label font-semibold uppercase tracking-wide text-muted-foreground">Jornada</h3>
                        {currentIndex === -1 && current && (
                            <p className="ds-type-body font-medium text-foreground">{current.label}</p>
                        )}
                        <ol className="space-y-1">
                            {path.map((stage, index) => {
                                const done = currentIndex > index;
                                const here = currentIndex === index;
                                return (
                                    <li key={stage.key} aria-current={here ? 'step' : undefined}
                                        className={`flex items-center gap-2 rounded-[var(--radius-control)] px-2 py-1 ds-type-label ${here ? 'bg-primary/10 font-semibold text-foreground' : done ? 'text-foreground' : 'text-muted-foreground'}`}>
                                        <span aria-hidden="true" className={`flex size-4 shrink-0 items-center justify-center rounded-full border ${here ? 'border-primary bg-primary' : done ? 'border-primary bg-card text-primary' : 'border-border bg-card'}`}>
                                            {done && <Check className="h-3 w-3" />}
                                        </span>
                                        <span className="min-w-0 flex-1 truncate">{stage.label}</span>
                                        {done && <span className="sr-only">concluída</span>}
                                    </li>
                                );
                            })}
                        </ol>
                    </section>

                    <dl className="space-y-2 border-t border-border pt-3">
                        {facts.map(([label, value]) => (
                            <div key={label} className="flex items-baseline justify-between gap-3 ds-type-label">
                                <dt className="shrink-0 text-muted-foreground">{label}</dt>
                                <dd className="min-w-0 text-right font-medium text-foreground [overflow-wrap:anywhere]">{loading ? '…' : value || 'não informado'}</dd>
                            </div>
                        ))}
                    </dl>

                    <Button asChild variant="outline" size="sm" className="w-full">
                        <Link href={`/leads?lead=${lead.id}`}><ExternalLink className="h-4 w-4" /> Abrir ficha completa</Link>
                    </Button>
                </>
            )}
        </div>
    );
}
