'use client';

import { useEffect, useState } from 'react';
import {
    CalendarClock, CheckCircle2, Circle, Edit, Flag, Link2, Mail, MapPin, Megaphone, MessageCircle, Phone,
    Plus, Sparkles, Tag, Trophy, User, X, XCircle,
} from 'lucide-react';
import { toast } from 'sonner';
import { Lead, LeadTask } from '@/types/lead';
import { createLeadTask, getLeadTasks, saveLeadNotes, setLeadTaskDone } from '@/app/(dashboard)/leads/actions';
import { leadStageKeyFor, leadStageKind, type LeadFunnel, type LeadStageTone } from '@/config/lead-funnel';
import { Sheet, SheetContent, SheetDescription, SheetTitle } from '@/components/ui/sheet';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { whatsappDigits } from '@/utils/whatsapp';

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
}

/**
 * Lead detail as a wide side drawer over the board: stage and quick actions on
 * top, details on the left, history / tasks / notes on the right.
 */
export function LeadDrawer({ lead, funnel, onClose, onEdit, onMove, onNotesSaved }: LeadDrawerProps) {
    return (
        <Sheet open={!!lead} onOpenChange={(open) => { if (!open) onClose(); }}>
            <SheetContent
                side="right"
                showCloseButton={false}
                data-qa-region="lead-drawer"
                className="w-full gap-0 overflow-hidden p-0 sm:max-w-5xl"
            >
                {lead && <LeadDrawerBody key={lead.id} lead={lead} funnel={funnel} onClose={onClose} onEdit={onEdit} onMove={onMove} onNotesSaved={onNotesSaved} />}
            </SheetContent>
        </Sheet>
    );
}

function LeadDrawerBody({ lead, funnel, onClose, onEdit, onMove, onNotesSaved }: LeadDrawerProps & { lead: Lead }) {
    const stageKey = leadStageKeyFor(funnel, lead.status);
    const stage = funnel.stages.find((item) => item.key === stageKey) || funnel.stages[0];
    const wonStage = funnel.stages.find((item) => item.kind === 'won');
    const lostStage = funnel.stages.find((item) => item.kind === 'lost');
    const isLost = leadStageKind(funnel, stageKey) === 'lost';
    const name = lead.contact_name || lead.company || 'Lead sem nome';
    const company = lead.company && lead.company !== lead.contact_name ? lead.company : null;
    const phone = lead.mobile_phone || lead.phone;
    const whatsapp = whatsappDigits(phone);
    const utm: Array<[string, string | null | undefined]> = [
        ['Campanha', lead.utm_campaign], ['Fonte', lead.utm_source], ['Meio', lead.utm_medium], ['Conteúdo', lead.utm_content],
    ];
    const hasUtm = utm.some(([, value]) => !!value);

    return (
        <div className="flex h-full min-h-0 flex-col">
            <header className="flex flex-wrap items-center gap-2 border-b border-border px-4 py-3">
                <label htmlFor="lead-drawer-stage" className="sr-only">Etapa do lead</label>
                <div className="flex items-center gap-2 rounded-full border border-border bg-card px-3 py-1">
                    <span aria-hidden="true" className={`size-2.5 rounded-full ${TONE_DOT[stage.tone]}`} />
                    <select
                        id="lead-drawer-stage"
                        value={stageKey}
                        onChange={(event) => onMove(lead.id, event.target.value)}
                        className="focus-ring bg-transparent ds-type-body font-medium text-foreground"
                    >
                        {funnel.stages.map((item) => <option key={item.key} value={item.key}>{item.label}</option>)}
                    </select>
                </div>
                <div className="ml-auto flex flex-wrap items-center gap-2">
                    {whatsapp && (
                        <Button asChild variant="outline" size="sm">
                            <a href={`https://wa.me/${whatsapp}`} target="_blank" rel="noopener noreferrer">
                                <MessageCircle className="h-4 w-4" /> Ver conversa
                            </a>
                        </Button>
                    )}
                    {lostStage && stageKey !== lostStage.key && (
                        <Button variant="outline" size="sm" onClick={() => onMove(lead.id, lostStage.key)}>
                            <XCircle className="h-4 w-4" /> Marcar como {lostStage.label.toLowerCase()}
                        </Button>
                    )}
                    {wonStage && stageKey !== wonStage.key && (
                        <Button size="sm" onClick={() => onMove(lead.id, wonStage.key)}>
                            <Trophy className="h-4 w-4" /> Marcar como {wonStage.label.toLowerCase()}
                        </Button>
                    )}
                    <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="Editar lead" onClick={() => onEdit(lead)}>
                        <Edit className="h-4 w-4" />
                    </Button>
                    <Button variant="ghost" size="icon" className="h-8 w-8" aria-label="Fechar ficha do lead" onClick={onClose}>
                        <X className="h-4 w-4" />
                    </Button>
                </div>
            </header>

            <div className="grid min-h-0 flex-1 grid-cols-1 overflow-y-auto lg:grid-cols-[minmax(0,1fr)_22rem] lg:overflow-hidden">
                <section aria-label="Dados do lead" className="space-y-6 px-6 py-6 lg:overflow-y-auto">
                    <div>
                        <SheetTitle className="ds-type-page-title text-foreground [overflow-wrap:anywhere]">{name}</SheetTitle>
                        <SheetDescription className="mt-1 flex items-center gap-2">
                            <span>{stage.label}</span>
                            {company && <><span aria-hidden="true">·</span><span>{company}</span></>}
                        </SheetDescription>
                    </div>

                    {isLost && (
                        <div className="space-y-2 rounded-[var(--radius-panel)] border border-border bg-surface-subtle p-3">
                            <label htmlFor="lead-drawer-reason" className="ds-type-label font-medium text-foreground">Motivo de saída</label>
                            <select
                                id="lead-drawer-reason"
                                value={lead.lost_reason || ''}
                                onChange={(event) => onMove(lead.id, stageKey, event.target.value || null)}
                                className="focus-ring h-9 w-full rounded-[var(--radius-control)] border border-border bg-background px-2 ds-type-body text-foreground"
                            >
                                <option value="">Escolher motivo…</option>
                                {funnel.lossReasons.map((reason) => <option key={reason} value={reason}>{reason}</option>)}
                            </select>
                        </div>
                    )}

                    <DetailSection title="Contato">
                        <DetailRow icon={User} label="Nome" value={name} />
                        <DetailRow icon={Phone} label="Telefone" value={phone} />
                        <DetailRow icon={Mail} label="E-mail" value={lead.email} />
                        <DetailRow icon={User} label="Responsável" value={lead.owner} />
                        <DetailRow icon={CalendarClock} label="Chegou em" value={formatDate(lead.created_at, true)} />
                    </DetailSection>

                    <DetailSection title="Origem e detalhes">
                        <DetailRow icon={Link2} label="Origem" value={lead.source || lead.origin} />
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
                    </DetailSection>
                </section>

                <aside aria-label="Histórico, tarefas e notas" className="flex min-h-0 flex-col border-t border-border bg-surface-subtle lg:border-l lg:border-t-0">
                    <Tabs defaultValue="history" className="flex min-h-0 flex-1 flex-col p-4">
                        <TabsList aria-label="Seções da ficha">
                            <TabsTrigger value="history">Histórico</TabsTrigger>
                            <TabsTrigger value="tasks">Tarefas</TabsTrigger>
                            <TabsTrigger value="notes">Notas</TabsTrigger>
                        </TabsList>
                        <TabsContent value="history" className="mt-4 min-h-0 flex-1 overflow-y-auto"><LeadHistory lead={lead} stageLabel={stage.label} /></TabsContent>
                        <TabsContent value="tasks" className="mt-4 min-h-0 flex-1 overflow-y-auto"><LeadTasks leadId={lead.id} /></TabsContent>
                        <TabsContent value="notes" className="mt-4 min-h-0 flex-1 overflow-y-auto"><LeadNotes lead={lead} onSaved={onNotesSaved} /></TabsContent>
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

/** Only events the CRM actually stores; stage-by-stage history is not recorded yet. */
function LeadHistory({ lead, stageLabel }: { lead: Lead; stageLabel: string }) {
    const events: Array<{ icon: typeof Flag; title: string; detail: string }> = [];
    if (lead.updated_at && lead.updated_at !== lead.created_at) {
        events.push({ icon: Sparkles, title: `Etapa atual: ${stageLabel}`, detail: `Última atualização em ${formatDate(lead.updated_at, true)}` });
    }
    if (lead.lost_reason) events.push({ icon: XCircle, title: `Motivo: ${lead.lost_reason}`, detail: 'Motivo de saída registrado' });
    events.push({ icon: Flag, title: 'Lead criado', detail: `${lead.source ? `Origem: ${lead.source} · ` : ''}${formatDate(lead.created_at, true)}` });
    return (
        <ol className="space-y-4">
            {events.map((event) => (
                <li key={event.title} className="flex gap-3">
                    <span className="flex size-7 shrink-0 items-center justify-center rounded-full border border-border bg-card">
                        <event.icon aria-hidden="true" className="h-3.5 w-3.5 text-muted-foreground" />
                    </span>
                    <div className="min-w-0">
                        <p className="ds-type-body font-medium text-foreground">{event.title}</p>
                        <p className="ds-type-label text-muted-foreground">{event.detail}</p>
                    </div>
                </li>
            ))}
        </ol>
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
