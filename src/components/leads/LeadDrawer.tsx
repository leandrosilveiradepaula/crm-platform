'use client';

import { useEffect, useState } from 'react';
import {
    CalendarCheck, CalendarClock, CheckCircle2, ExternalLink, Send, Circle, Download, Edit, Flag, Link2, Loader2, Mail, MapPin, Megaphone, MessageCircle, MoreHorizontal, Phone, Bot, CalendarX, StickyNote, UserX,
    Plus, ShieldCheck, Sparkles, Tag, Trash2, Trophy, User, X, XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import { Lead, LeadTask } from '@/types/lead';
import { getLeadFlow } from '@/app/(dashboard)/atendimento/actions';
import { FlowAnswers } from '@/components/flows/FlowAnswers';
import { PatientRecordPanel } from './PatientRecordPanel';
import { SessionNotes } from './SessionNotes';
import { PatientSurveys } from './PatientSurveys';
import { LeadNextStep } from './LeadNextStep';
import { LeadFrequency } from './LeadFrequency';
import { PatientPaymentPolicy } from './PatientPaymentPolicy';
import { FinancialGuardian } from './FinancialGuardian';
import { MinorAuthorization } from './MinorAuthorization';
import { PatientHealthPlan } from './PatientHealthPlan';
import { createLeadTask, eraseLeadData, exportLeadData, getLeadConversationId, getLeadTimeline, startLeadConversation, getLeadTasks, saveLeadNotes, setLeadOwner, setLeadTaskDone } from '@/app/(dashboard)/leads/actions';
import { usePermissions } from '@/hooks/usePermissions';
import type { LeadMember } from '@/config/lead-journey';
import { leadStageKeyFor, leadStageKind, type LeadFunnel, type LeadStageTone } from '@/config/lead-funnel';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { whatsappDigits } from '@/utils/whatsapp';
import { LEAD_TIMELINE_GROUP_LABELS, type LeadTimelineEntry, type LeadTimelineGroup, type LeadTimelineIcon } from '@/config/lead-timeline';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { SchedulingSheet } from '@/components/inbox/SchedulingSheet';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { LeadTagsEditor, LeadTemperaturePicker } from './LeadQualifiers';
import { useWorkspaceLayout } from '@/components/providers/WorkspaceLayoutProvider';
import { leadSourceLabel } from '@/config/lead-journey';
import { cn } from '@/lib/utils';
import { SUGGESTED_LEAD_TAGS } from '@/config/lead-tags';

const TONE_DOT: Record<LeadStageTone, string> = {
    new: 'bg-primary',
    qualification: 'bg-stage-qualification',
    proposal: 'bg-stage-proposal',
    negotiation: 'bg-stage-negotiation',
    won: 'bg-stage-won',
    lost: 'bg-stage-lost',
};

const formatDate = (iso?: string | null, withTime = false) => {
    if (!iso) return '—';
    const date = new Date(iso.length === 10 ? `${iso}T12:00:00` : iso);
    if (Number.isNaN(date.getTime())) return '—';
    return date.toLocaleString('pt-BR', withTime
        ? { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' }
        : { day: '2-digit', month: '2-digit', year: 'numeric' });
};

interface LeadDrawerProps {
    lead: Lead | null;
    funnel: LeadFunnel;
    onClose: () => void;
    onEdit: (lead: Lead) => void;
    onMove: (leadId: string, status: string, lostReason?: string | null) => void;
    onNotesSaved?: (leadId: string, notes: string) => void;
    /** Members who can own the lead. */
    members?: LeadMember[];
    /** Changes when the lead moved, so the history reloads. */
    historyVersion?: number;
    onOwnerChanged?: (leadId: string, ownerId: string | null) => void;
    /** The lead's data was erased on request (LGPD). */
    onErased?: (leadId: string) => void;
    /** Tags offered when adding one (in use first, then suggestions). */
    tagOptions?: string[];
    /** Temperature or tags changed in the ficha. */
    onQualifiersChanged?: (leadId: string, patch: Partial<Pick<Lead, 'temperature' | 'tags'>>) => void;
}

/**
 * Lead detail as a wide side drawer over the board: stage and quick actions on
 * top, details on the left, history / tasks / notes on the right.
 */
export function LeadDrawer({ lead, ...props }: LeadDrawerProps) {
    return (
        <Sheet open={!!lead} onOpenChange={(open) => { if (!open) props.onClose(); }}>
            <SheetContent
                side="right"
                showCloseButton={false}
                data-qa-region="lead-drawer"
                className="w-full gap-0 overflow-hidden p-0 sm:inset-y-2 sm:right-2 sm:h-auto sm:max-w-5xl sm:rounded-[var(--radius-panel)] sm:border sm:border-border"
            >
                {lead && <LeadDrawerBody key={lead.id} lead={lead} {...props} />}
            </SheetContent>
        </Sheet>
    );
}

function LeadDrawerBody({ lead, funnel, onClose, onEdit, onMove, onNotesSaved, members = [], historyVersion = 0, onOwnerChanged, onErased, tagOptions = [...SUGGESTED_LEAD_TAGS], onQualifiersChanged }: LeadDrawerProps & { lead: Lead }) {
    const { can } = usePermissions();
    const care = useWorkspaceLayout() === 'care';
    const [ownerVersion, setOwnerVersion] = useState(0);
    const stageKey = leadStageKeyFor(funnel, lead.status);
    const stage = funnel.stages.find((item) => item.key === stageKey) || funnel.stages[0];
    const wonStage = funnel.stages.find((item) => item.kind === 'won');
    const lostStage = funnel.stages.find((item) => item.kind === 'lost');
    const isLost = leadStageKind(funnel, stageKey) === 'lost';
    // "Encerrado / alta": why care ended (agreed discharge, stopped coming...), for the indicators.
    const isClosed = leadStageKind(funnel, stageKey) === 'closed' && funnel.endReasons.length > 0;
    const name = lead.contact_name || lead.company || 'Lead sem nome';
    const company = lead.company && lead.company !== lead.contact_name ? lead.company : null;
    const phone = lead.mobile_phone || lead.phone;
    const whatsapp = whatsappDigits(phone);
    // The conversation in the service inbox, when there is one; otherwise WhatsApp itself.
    const [conversationId, setConversationId] = useState<string | null>(null);
    const router = useRouter();
    const [confirmSend, setConfirmSend] = useState(false);
    const [sending, setSending] = useState(false);
    const [scheduling, setScheduling] = useState(false);
    const sendFirstMessage = async () => {
        setSending(true);
        try {
            const result = await startLeadConversation(lead.id);
            if (result.success) {
                toast.success('Mensagem enviada. A conversa abriu na central.');
                router.push(`/atendimento?conversa=${result.conversationId}`);
                return;
            }
            toast.error(result.error);
            if (result.conversationId) setConversationId(result.conversationId);
        } catch {
            toast.error('Não foi possível enviar a mensagem.');
        } finally {
            setSending(false);
            setConfirmSend(false);
        }
    };
    useEffect(() => {
        let active = true;
        getLeadConversationId(lead.id).then((id) => { if (active) setConversationId(id); }).catch(() => undefined);
        return () => { active = false; };
    }, [lead.id]);
    const utm: Array<[string, string | null | undefined]> = [
        ['Campanha', lead.utm_campaign], ['Fonte', lead.utm_source], ['Meio', lead.utm_medium], ['Conteúdo', lead.utm_content],
    ];
    const hasUtm = utm.some(([, value]) => !!value);

    return (
        <div className="flex h-full min-h-0 flex-col">
            <header className="space-y-2 border-b border-border px-4 py-3">
                <div className="flex items-center gap-2">
                    <label htmlFor="lead-drawer-stage" className="sr-only">Etapa do lead</label>
                    <div className="flex min-w-0 items-center gap-2 rounded-full border border-border bg-card px-3 py-1">
                        <span aria-hidden="true" className={`size-2.5 shrink-0 rounded-full ${TONE_DOT[stage.tone]}`} />
                        <select
                            id="lead-drawer-stage"
                            value={stageKey}
                            onChange={(event) => onMove(lead.id, event.target.value)}
                            className="focus-ring min-w-0 bg-transparent ds-type-body font-medium text-foreground"
                        >
                            {funnel.stages.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}
                        </select>
                    </div>
                    <div className="ml-auto flex items-center gap-1">
                        <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="Editar lead" onClick={() => onEdit(lead)}>
                            <Edit className="h-4 w-4" />
                        </Button>
                        <DropdownMenu>
                            <DropdownMenuTrigger asChild>
                                <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="Mais ações do lead">
                                    <MoreHorizontal className="h-4 w-4" />
                                </Button>
                            </DropdownMenuTrigger>
                            <DropdownMenuContent align="end" className="min-w-56">
                                {wonStage && stageKey !== wonStage.key && (
                                    <DropdownMenuItem onSelect={() => onMove(lead.id, wonStage.key)}>
                                        <Trophy className="h-4 w-4" /> Marcar como {wonStage.label.toLowerCase()}
                                    </DropdownMenuItem>
                                )}
                                {lostStage && stageKey !== lostStage.key && (
                                    <DropdownMenuItem onSelect={() => onMove(lead.id, lostStage.key)}>
                                        <XCircle className="h-4 w-4" /> Marcar como {lostStage.label.toLowerCase()}
                                    </DropdownMenuItem>
                                )}
                                {whatsapp && (
                                    <>
                                        <DropdownMenuSeparator />
                                        <DropdownMenuItem asChild>
                                            <a href={`https://wa.me/${whatsapp}`} target="_blank" rel="noopener noreferrer">
                                                <ExternalLink className="h-4 w-4" /> Abrir no WhatsApp do aparelho
                                            </a>
                                        </DropdownMenuItem>
                                    </>
                                )}
                            </DropdownMenuContent>
                        </DropdownMenu>
                        <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="Fechar ficha do lead" onClick={onClose}>
                            <X className="h-4 w-4" />
                        </Button>
                    </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                    {conversationId ? (
                        <Button asChild variant="outline" size="sm" className="flex-1 sm:flex-none">
                            <Link href={`/atendimento?conversa=${conversationId}`}>
                                <MessageCircle className="h-4 w-4" /> Ver conversa
                            </Link>
                        </Button>
                    ) : whatsapp && can('leads:edit') && (
                        <Button variant="outline" size="sm" className="flex-1 sm:flex-none" onClick={() => setConfirmSend(true)} disabled={sending}>
                            <Send className="h-4 w-4" /> Enviar WhatsApp
                        </Button>
                    )}
                    {can('leads:edit') && (
                        <Button size="sm" className="flex-1 sm:flex-none" onClick={() => setScheduling(true)}>
                            <CalendarCheck className="h-4 w-4" /> Agendar
                        </Button>
                    )}
                </div>
            </header>
            {confirmSend && (
                <div role="alertdialog" aria-labelledby="lead-first-message" className="flex flex-wrap items-center gap-2 border-b border-border bg-surface-subtle px-4 py-3">
                    <p id="lead-first-message" className="ds-type-body text-foreground">Enviar o modelo de primeira mensagem para {phone}? A conversa abre na central com você.</p>
                    <div className="ml-auto flex gap-2">
                        <Button size="sm" onClick={() => void sendFirstMessage()} disabled={sending}>
                            {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Enviar
                        </Button>
                        <Button size="sm" variant="ghost" onClick={() => setConfirmSend(false)} disabled={sending}>Cancelar</Button>
                    </div>
                </div>
            )}
            <SchedulingSheet
                open={scheduling}
                onOpenChange={setScheduling}
                target={conversationId ? { conversationId } : { leadId: lead.id }}
                contactName={name}
                onChanged={() => router.refresh()}
            />

            <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-[minmax(0,1fr)_22rem] lg:overflow-hidden">
                <section aria-label="Dados do lead" className="space-y-6 px-6 py-6 lg:overflow-y-auto">
                    <div>
                        <SheetTitle className="ds-type-page-title text-foreground [overflow-wrap:anywhere]">{name}</SheetTitle>
                        <SheetDescription className="mt-1 flex items-center gap-2">
                            <span>{stage.label}</span>
                            {company && <><span aria-hidden="true">·</span><span>{company}</span></>}
                        </SheetDescription>
                    </div>

                    {can('leads:edit') && <LeadNextStep leadId={lead.id} stageKind={leadStageKind(funnel, stageKey)} onSchedule={() => setScheduling(true)} version={scheduling ? 1 : 0} />}
                    {can('leads:edit') && <LeadFrequency leadId={lead.id} version={scheduling ? 1 : 0} />}

                    <div className={cn('grid gap-4 rounded-[var(--radius-panel)] border border-border p-3', !care && 'sm:grid-cols-2')} data-qa-region="lead-qualifiers">
                        {/* "Quente, morno, frio" is a sales idea: a clinic uses the tags only. */}
                        {!care && (
                        <div className="space-y-2">
                            <p className="ds-type-label font-semibold text-muted-foreground">Temperatura</p>
                            <LeadTemperaturePicker leadId={lead.id} value={lead.temperature} disabled={!can('leads:edit')}
                                onChanged={(temperature) => onQualifiersChanged?.(lead.id, { temperature })} />
                        </div>
                        )}
                        <div className="space-y-2">
                            <p className="ds-type-label font-semibold text-muted-foreground">Etiquetas</p>
                            <LeadTagsEditor leadId={lead.id} tags={lead.tags} options={tagOptions} disabled={!can('leads:edit')}
                                onChanged={(tags) => onQualifiersChanged?.(lead.id, { tags })} />
                        </div>
                    </div>

                    {(isLost || isClosed) && (
                        <div className="space-y-2 rounded-[var(--radius-panel)] border border-border bg-surface-subtle p-3">
                            <label htmlFor="lead-drawer-reason" className="ds-type-label font-medium text-foreground">{isClosed ? 'Por que o acompanhamento terminou?' : 'Motivo de saída'}</label>
                            <select
                                id="lead-drawer-reason"
                                value={lead.lost_reason || ''}
                                onChange={(event) => onMove(lead.id, stageKey, event.target.value || null)}
                                className="focus-ring h-9 w-full rounded-[var(--radius-control)] border border-border bg-background px-2 ds-type-body text-foreground"
                            >
                                <option value="">Escolher motivo…</option>
                                {lead.lost_reason && !(isClosed ? funnel.endReasons : funnel.lossReasons).includes(lead.lost_reason) && <option value={lead.lost_reason} disabled>{lead.lost_reason} (motivo antigo)</option>}
                                {(isClosed ? funnel.endReasons : funnel.lossReasons).map((reason) => <option key={reason} value={reason}>{reason}</option>)}
                            </select>
                        </div>
                    )}

                    <DetailSection title="Contato">
                        <DetailRow icon={User} label="Nome" value={name} />
                        <DetailRow icon={Phone} label="Telefone" value={phone} />
                        <DetailRow icon={Mail} label="E-mail" value={lead.email} />
                        <OwnerRow lead={lead} members={members} onChanged={(ownerId) => { onOwnerChanged?.(lead.id, ownerId); setOwnerVersion((v) => v + 1); }} />
                        <DetailRow icon={CalendarClock} label="Chegou em" value={formatDate(lead.created_at, true)} />
                    </DetailSection>

                    <DetailSection title="Origem e detalhes">
                        <DetailRow icon={Link2} label="Origem" value={leadSourceLabel(lead.source || lead.origin, care)} />
                        {hasUtm && (
                            <div className="flex gap-3 border-b border-border py-2.5">
                                <Megaphone aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                                <span className="w-32 shrink-0 ds-type-body text-muted-foreground">Origem do lead</span>
                                <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
                                    {utm.filter(([, value]) => !!value).map(([label, value]) => (
                                        <div key={label} className="contents">
                                            <dt className="ds-type-label text-muted-foreground">{label}</dt>
                                            <dd className="ds-type-body text-foreground [overflow-wrap:anywhere]">{value}</dd>
                                        </div>
                                    ))}
                                </dl>
                            </div>
                        )}
                        <DetailRow icon={MapPin} label="Unidade" value={lead.unit} />
                        <DetailRow icon={Tag} label="Interesse" value={lead.interest} />
                        {can('billing:view') && <PatientPaymentPolicy key={`policy-${lead.id}`} leadId={lead.id} showDueDay={can('leads:edit')} showWhatsApp={can('leads:edit') && can('billing:confirm')} />}
                        {can('leads:edit') && funnel.contactModel === 'person' && <MinorAuthorization key={`minor-${lead.id}`} leadId={lead.id} />}
                        {can('billing:view') && funnel.contactModel === 'person' && <FinancialGuardian key={`guardian-${lead.id}`} leadId={lead.id} />}
                        {can('leads:edit') && funnel.contactModel === 'person' && <PatientHealthPlan key={`health-plan-${lead.id}`} leadId={lead.id} />}
                    </DetailSection>

                    {can('leads:edit') && <FlowAnswers reloadKey={lead.id} load={() => getLeadFlow(lead.id)} />}

                    {/* Health data: the server decides who sees it (administrators, listed users, the professional). */}
                    <SessionNotes leadId={lead.id} />

                    {/* Satisfaction answers: administrators only (the server decides). */}
                    {funnel.contactModel === 'person' && can('billing:view') && <PatientSurveys leadId={lead.id} />}

                    {can('leads:delete') && <PrivacySection person={funnel.contactModel === 'person'} lead={lead} name={name} onErased={() => onErased?.(lead.id)} />}
                </section>

                <aside aria-label="Histórico, tarefas e notas" className="flex min-h-0 flex-col border-t border-border bg-surface-subtle lg:border-l lg:border-t-0">
                    <Tabs defaultValue={can('billing:view') ? 'history' : 'agenda'} className="flex min-h-0 flex-1 flex-col p-4">
                        <TabsList aria-label="Seções da ficha">
                            {can('billing:view') && <TabsTrigger value="history">Histórico</TabsTrigger>}
                            <TabsTrigger value="agenda">Agenda</TabsTrigger>
                            {can('billing:view') && <TabsTrigger value="finance">Financeiro</TabsTrigger>}
                            <TabsTrigger value="tasks">Tarefas</TabsTrigger>
                            {can('billing:view') && <TabsTrigger value="notes">Notas</TabsTrigger>}
                        </TabsList>
                        {can('billing:view') && <TabsContent value="history" className="mt-4 min-h-0 flex-1 overflow-y-auto"><LeadHistory lead={lead} version={historyVersion + ownerVersion} /></TabsContent>}
                        <TabsContent value="agenda" className="mt-4 min-h-0 flex-1 overflow-y-auto"><PatientRecordPanel leadId={lead.id} part="agenda" /></TabsContent>
                        {can('billing:view') && <TabsContent value="finance" className="mt-4 min-h-0 flex-1 overflow-y-auto"><PatientRecordPanel leadId={lead.id} part="finance" /></TabsContent>}
                        <TabsContent value="tasks" className="mt-4 min-h-0 flex-1 overflow-y-auto"><LeadTasks leadId={lead.id} /></TabsContent>
                        {can('billing:view') && <TabsContent value="notes" className="mt-4 min-h-0 flex-1 overflow-y-auto"><LeadNotes lead={lead} onSaved={onNotesSaved} /></TabsContent>}
                    </Tabs>
                </aside>
            </div>
        </div>
    );
}

function DetailSection({ title, children }: { title: string; children: React.ReactNode }) {
    return (
        <section>
            <h3 className="mb-1 ds-type-body font-semibold text-foreground">{title}</h3>
            <div>{children}</div>
        </section>
    );
}

function DetailRow({ icon: Icon, label, value }: { icon: typeof User; label: string; value?: string | null }) {
    return (
        <div className="flex items-start gap-3 border-b border-border py-2.5">
            <Icon aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
            <span className="w-32 shrink-0 ds-type-body text-muted-foreground">{label}</span>
            <span className="min-w-0 ds-type-body text-foreground [overflow-wrap:anywhere]">{value || '—'}</span>
        </div>
    );
}

function OwnerRow({ lead, members, onChanged }: { lead: Lead; members: LeadMember[]; onChanged: (ownerId: string | null) => void }) {
    const [saving, setSaving] = useState(false);
    const legacy = !lead.owner_id && lead.owner?.trim() ? lead.owner.trim() : null;
    const change = async (value: string) => {
        const ownerId = value || null;
        setSaving(true);
        try {
            const result = await setLeadOwner(lead.id, ownerId);
            if (!result.success) throw new Error(result.error);
            onChanged(ownerId);
            toast.success(ownerId ? 'Responsável definido.' : 'Responsável removido.');
        } catch {
            toast.error('Não foi possível trocar o responsável.');
        } finally {
            setSaving(false);
        }
    };
    return (
        <div className="flex items-start gap-3 border-b border-border py-2.5">
            <User aria-hidden="true" className="mt-2 h-4 w-4 shrink-0 text-muted-foreground" />
            <label htmlFor="lead-drawer-owner" className="w-32 shrink-0 pt-1.5 ds-type-body text-muted-foreground">Responsável</label>
            <div className="min-w-0 flex-1">
                <select
                    id="lead-drawer-owner"
                    value={lead.owner_id || ''}
                    disabled={saving}
                    onChange={(event) => void change(event.target.value)}
                    className="focus-ring h-9 w-full rounded-[var(--radius-control)] border border-border bg-background px-2 ds-type-body text-foreground"
                >
                    <option value="">Sem responsável</option>
                    {members.map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}
                </select>
                {legacy && <p className="mt-1 ds-type-label text-muted-foreground">Anotado antes: {legacy}</p>}
            </div>
        </div>
    );
}

/**
 * LGPD requests from the contact: export everything the CRM keeps about the
 * person, or erase it. Admins and managers only; the server audits both.
 */
function PrivacySection({ lead, name, onErased, person = false }: { lead: Lead; name: string; onErased: () => void; person?: boolean }) {
    const [busy, setBusy] = useState<'export' | 'erase' | null>(null);
    const [confirming, setConfirming] = useState(false);

    const download = async () => {
        setBusy('export');
        try {
            const data = await exportLeadData(lead.id);
            const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            link.download = `dados-do-contato-${new Date().toISOString().slice(0, 10)}.json`;
            link.click();
            URL.revokeObjectURL(url);
            toast.success('Arquivo com os dados do contato baixado.');
        } catch {
            toast.error('Não foi possível exportar os dados.');
        } finally {
            setBusy(null);
        }
    };

    const erase = async () => {
        setBusy('erase');
        try {
            await eraseLeadData(lead.id);
            toast.success('Dados do contato excluídos.');
            onErased();
        } catch {
            toast.error('Não foi possível excluir os dados.');
            setBusy(null);
        }
    };

    return (
        <section aria-labelledby="lead-privacy-title" className="space-y-3 rounded-[var(--radius-panel)] border border-border p-4">
            <div className="flex items-start gap-2">
                <ShieldCheck aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                <div>
                    <h3 id="lead-privacy-title" className="ds-type-body font-semibold text-foreground">Privacidade (LGPD)</h3>
                    <p className="text-metadata-ui text-muted-foreground">Quando a pessoa pedir, exporte tudo o que o CRM guarda dela ou exclua os dados pessoais: consultas, registros financeiros e anotações de atendimento são mantidos.</p>
                </div>
            </div>
            {!confirming ? (
                <div className="flex flex-wrap gap-2">
                    <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => void download()}>
                        {busy === 'export' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />} Exportar dados
                    </Button>
                    <Button variant="outline" size="sm" disabled={busy !== null} className="text-destructive-readable" onClick={() => setConfirming(true)}>
                        <Trash2 className="h-4 w-4" /> Excluir dados
                    </Button>
                </div>
            ) : (
                <div role="group" aria-labelledby="lead-erase-title" className="space-y-3 rounded-[var(--radius-control)] border border-destructive bg-destructive/5 p-3">
                    <p id="lead-erase-title" className="ds-type-body font-semibold text-foreground [overflow-wrap:anywhere]">Excluir todos os dados de {name}?</p>
                    <ul className="list-disc space-y-1 pl-5 text-metadata-ui text-foreground">
                        <li>Anonimiza {person ? 'o cadastro' : 'o lead'} e apaga o histórico, as tarefas, as notas, as conversas com as mensagens, o plano de saúde (carteirinha e senha) e os encaminhamentos com o arquivo e o CID. Consultas, registros financeiros e anotações de atendimento são mantidos. A data de nascimento e a autorização do responsável são apagadas se o paciente nunca foi atendido; se foi, ficam com o registro do atendimento.</li>
                        <li>Não dá para desfazer. Se precisar, exporte os dados antes.</li>
                        {!person && <li>Negócios e propostas criados a partir deste lead continuam e perdem o vínculo.</li>}
                    </ul>
                    <div className="flex flex-wrap gap-2">
                        <Button variant="outline" size="sm" disabled={busy !== null} onClick={() => setConfirming(false)}>Cancelar</Button>
                        <Button variant="destructive" size="sm" disabled={busy !== null} onClick={() => void erase()}>
                            {busy === 'erase' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />} Excluir definitivamente
                        </Button>
                    </div>
                </div>
            )}
        </section>
    );
}

const TIMELINE_ICON: Record<LeadTimelineIcon, typeof Flag> = {
    created: Flag, stage: Sparkles, owner: User, converted: Trophy,
    booked: CalendarCheck, rescheduled: CalendarClock, cancelled: CalendarX, attended: CheckCircle2, no_show: UserX,
    contact: MessageCircle, team: Send, agent: Bot, note: StickyNote,
};
const TIMELINE_TONE: Partial<Record<LeadTimelineIcon, string>> = { attended: 'text-success-readable', no_show: 'text-destructive-readable', cancelled: 'text-destructive-readable' };

/** Everything that happened with the lead in one list: journey, agenda and conversation. */
function LeadHistory({ lead, version }: { lead: Lead; version: number }) {
    const care = useWorkspaceLayout() === 'care';
    const [timeline, setTimeline] = useState<{ entries: LeadTimelineEntry[]; partial: boolean } | null>(null);
    const [group, setGroup] = useState<LeadTimelineGroup | 'all'>('all');
    useEffect(() => {
        let active = true;
        getLeadTimeline(lead.id)
            .then((result) => { if (active) setTimeline(result); })
            .catch(() => { if (active) { setTimeline({ entries: [], partial: true }); toast.error('Não foi possível carregar o histórico.'); } });
        return () => { active = false; };
    }, [lead.id, version]);

    if (timeline === null) return <p className="ds-type-label text-muted-foreground">Carregando histórico…</p>;
    const shown = group === 'all' ? timeline.entries : timeline.entries.filter((entry) => entry.group === group);
    const hasCreated = timeline.entries.some((entry) => entry.icon === 'created');
    const counts = (key: LeadTimelineGroup | 'all') => (key === 'all' ? timeline.entries.length : timeline.entries.filter((entry) => entry.group === key).length);
    return (
        <div className="space-y-3">
            <div role="radiogroup" aria-label="Mostrar no histórico" className="flex flex-wrap gap-1">
                {(['all', 'journey', 'agenda', 'conversation'] as const).map((key) => (
                    <button key={key} type="button" role="radio" aria-checked={group === key} onClick={() => setGroup(key)}
                        className={`focus-ring rounded-full px-2.5 py-1 ds-type-label font-semibold ${group === key ? 'bg-foreground text-background' : 'text-muted-foreground hover:bg-muted'}`}>
                        {LEAD_TIMELINE_GROUP_LABELS[key]} <span className="tabular-nums opacity-70">{counts(key)}</span>
                    </button>
                ))}
            </div>
            {timeline.partial && <p role="status" className="ds-type-label text-muted-foreground">Parte do histórico não carregou agora.</p>}
            <ol className="space-y-4" aria-label="Histórico do lead">
                {shown.map((entry) => {
                    const Icon = TIMELINE_ICON[entry.icon] || Flag;
                    return (
                        <li key={entry.id} className="flex gap-3">
                            <span className="flex size-7 shrink-0 items-center justify-center rounded-full border border-border bg-card">
                                <Icon aria-hidden="true" className={`h-3.5 w-3.5 ${TIMELINE_TONE[entry.icon] || 'text-muted-foreground'}`} />
                            </span>
                            <div className="min-w-0">
                                <p className="ds-type-body font-medium text-foreground [overflow-wrap:anywhere]">{care ? entry.title.replace(/^Lead criado/, 'Chegou') : entry.title}</p>
                                {entry.detail && <p className={`ds-type-label text-foreground [overflow-wrap:anywhere] ${entry.group === 'conversation' ? 'italic' : ''}`}>{entry.detail}</p>}
                                <p className="ds-type-label text-muted-foreground">{entry.actor ? `${entry.actor} · ` : ''}{formatDate(entry.at, true)}</p>
                            </div>
                        </li>
                    );
                })}
                {!hasCreated && (group === 'all' || group === 'journey') && (
                    <li className="flex gap-3">
                        <span className="flex size-7 shrink-0 items-center justify-center rounded-full border border-border bg-card">
                            <Flag aria-hidden="true" className="h-3.5 w-3.5 text-muted-foreground" />
                        </span>
                        <div className="min-w-0">
                            <p className="ds-type-body font-medium text-foreground">{care ? 'Chegou' : 'Lead criado'}</p>
                            <p className="ds-type-label text-muted-foreground">{(lead.source || lead.origin) ? `Origem: ${leadSourceLabel(lead.source || lead.origin, care)} · ` : ''}{formatDate(lead.created_at, true)}</p>
                        </div>
                    </li>
                )}
                {shown.length === 0 && hasCreated && <li className="ds-type-label text-muted-foreground">Nada aqui ainda.</li>}
            </ol>
        </div>
    );
}

function LeadTasks({ leadId }: { leadId: string }) {
    const [tasks, setTasks] = useState<LeadTask[] | null>(null);
    const [title, setTitle] = useState('');
    const [due, setDue] = useState('');
    const [saving, setSaving] = useState(false);

    const load = () => getLeadTasks(leadId).then(setTasks).catch(() => { setTasks([]); toast.error('Não foi possível carregar as tarefas.'); });
    useEffect(() => { void load(); }, [leadId]); // eslint-disable-line react-hooks/exhaustive-deps

    const add = async (event: React.FormEvent) => {
        event.preventDefault();
        if (!title.trim()) return;
        setSaving(true);
        try {
            const result = await createLeadTask(leadId, title, due || null);
            if (!result.success) throw new Error(result.error);
            setTitle(''); setDue('');
            await load();
        } catch {
            toast.error('Não foi possível criar a tarefa.');
        } finally {
            setSaving(false);
        }
    };

    const toggle = async (task: LeadTask) => {
        const done = task.status !== 'completed';
        setTasks((current) => current?.map((item) => (item.id === task.id ? { ...item, status: done ? 'completed' : 'pending' } : item)) || null);
        try { await setLeadTaskDone(leadId, task.id, done); } catch { toast.error('Não foi possível atualizar a tarefa.'); void load(); }
    };

    return (
        <div className="space-y-4">
            <form onSubmit={add} className="space-y-2">
                <label htmlFor="lead-task-title" className="sr-only">Nova tarefa</label>
                <Input id="lead-task-title" value={title} maxLength={200} onChange={(e) => setTitle(e.target.value)} placeholder="Nova tarefa, ex.: retornar amanhã" />
                <div className="flex gap-2">
                    <label htmlFor="lead-task-due" className="sr-only">Prazo</label>
                    <Input id="lead-task-due" type="date" value={due} onChange={(e) => setDue(e.target.value)} className="flex-1" />
                    <Button type="submit" size="sm" disabled={saving || !title.trim()}><Plus className="h-4 w-4" /> Adicionar</Button>
                </div>
            </form>
            {tasks === null ? (
                <p className="ds-type-label text-muted-foreground">Carregando tarefas…</p>
            ) : tasks.length === 0 ? (
                <p className="ds-type-label text-muted-foreground">Nenhuma tarefa para este lead.</p>
            ) : (
                <ul className="space-y-2">
                    {tasks.map((task) => {
                        const done = task.status === 'completed';
                        return (
                            <li key={task.id} className="flex items-start gap-2 rounded-[var(--radius-control)] border border-border bg-card p-2">
                                <button type="button" onClick={() => toggle(task)} aria-pressed={done} aria-label={done ? `Reabrir ${task.title}` : `Concluir ${task.title}`} className="focus-ring mt-0.5 rounded-full text-muted-foreground hover:text-foreground">
                                    {done ? <CheckCircle2 className="h-4 w-4 text-success-readable" /> : <Circle className="h-4 w-4" />}
                                </button>
                                <div className="min-w-0">
                                    <p className={`ds-type-body text-foreground [overflow-wrap:anywhere] ${done ? 'line-through opacity-70' : ''}`}>{task.title}</p>
                                    {task.dueDate && <p className="ds-type-label text-muted-foreground">Prazo: {formatDate(task.dueDate)}</p>}
                                </div>
                            </li>
                        );
                    })}
                </ul>
            )}
        </div>
    );
}

function LeadNotes({ lead, onSaved }: { lead: Lead; onSaved?: (leadId: string, notes: string) => void }) {
    const [notes, setNotes] = useState(lead.notes || '');
    const [saving, setSaving] = useState(false);
    const dirty = notes !== (lead.notes || '');
    const save = async () => {
        setSaving(true);
        try { await saveLeadNotes(lead.id, notes); onSaved?.(lead.id, notes); toast.success('Notas salvas.'); }
        catch { toast.error('Não foi possível salvar as notas.'); }
        finally { setSaving(false); }
    };
    return (
        <div className="space-y-2">
            <label htmlFor="lead-notes" className="sr-only">Notas do lead</label>
            <Textarea id="lead-notes" rows={10} maxLength={5000} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Observações administrativas do atendimento. Não registre informações clínicas." />
            <div className="flex justify-end">
                <Button size="sm" onClick={save} disabled={saving || !dirty}>Salvar notas</Button>
            </div>
        </div>
    );
}
