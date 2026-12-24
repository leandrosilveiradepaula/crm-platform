'use client';

import { useMemo, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { BookOpen, Bot, BrainCircuit, MessagesSquare, Building2, CircleHelp, Clock, FileText, Gauge, Info, Loader2, Lock, Plus, Save, ShieldCheck, Stethoscope, Trash2, UserRound, Workflow } from 'lucide-react';
import { cn } from '@/lib/utils';
import { ServiceAgentOverview, type ServiceAgentOverviewFacts } from '@/components/settings/ServiceAgentOverview';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { ThemeSelect } from '@/components/ui/theme/ThemeComponents';
import Link from 'next/link';
import { saveServiceAgentSettings } from '@/app/(dashboard)/settings/actions';
import { saveAgentCanBook } from '@/app/(dashboard)/settings/scheduling-actions';
import { ServiceAgentDocuments } from '@/components/settings/ServiceAgentDocuments';
import { ServiceAgentLlm } from '@/components/settings/ServiceAgentLlm';
import { ServiceAgentTestChat } from '@/components/settings/ServiceAgentTestChat';
import type { ServiceAgentLlmView } from '@/config/service-agent-llm';
import { APPOINTMENT_CHANGE_MODES, APPOINTMENT_CHANGE_MODE_LABELS } from '@/config/reception-automation';
import { usePermissions } from '@/hooks/usePermissions';
import {
    SERVICE_AGENT_LIMITS as L,
    SERVICE_AGENT_PRICE_POLICIES,
    SERVICE_AGENT_PRICE_POLICY_LABELS,
    SERVICE_AGENT_TONES,
    SERVICE_AGENT_TONE_LABELS,
    SERVICE_AGENT_AREAS,
    SERVICE_AGENT_AREA_LABELS,
    buildServiceAgentInstructions,
    sanitizeServiceAgentSettings,
    serviceAgentFixedRules,
    type ServiceAgentDocument,
    type ServiceAgentPricePolicy,
    type ServiceAgentSettings as AgentSettings,
    type ServiceAgentTone,
    type ServiceAgentArea,
} from '@/config/service-agent';

const AREA_ICONS: Record<ServiceAgentArea, typeof Bot> = {
    overview: Gauge, behavior: UserRound, knowledge: BookOpen, guidelines: ShieldCheck, simulator: MessagesSquare, connection: BrainCircuit,
};
const SAVED_AREAS: readonly ServiceAgentArea[] = ['behavior', 'knowledge', 'guidelines'];

const labelClass = 'text-muted-foreground text-metadata-ui font-semibold tracking-normal';

function Section({ icon: Icon, title, description, children, region }: { icon: typeof Bot; title: string; description: string; children: ReactNode; region: string }) {
    return (
        <section aria-labelledby={`agent-${region}-title`} data-qa-agent-section={region} className="space-y-4 rounded-[var(--radius-panel)] border border-border bg-surface-raised p-4">
            <div className="flex items-start gap-3">
                <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary"><Icon className="h-4 w-4" /></span>
                <div className="min-w-0">
                    <h4 id={`agent-${region}-title`} className="ds-type-body font-semibold text-foreground">{title}</h4>
                    <p className="text-metadata-ui text-muted-foreground">{description}</p>
                </div>
            </div>
            {children}
        </section>
    );
}

/** Editable list of short texts (convênios, handoff topics). */
function TagList({ id, label, items, max, length, placeholder, disabled, onChange }: { id: string; label: string; items: string[]; max: number; length: number; placeholder: string; disabled: boolean; onChange: (items: string[]) => void }) {
    const [draft, setDraft] = useState('');
    const add = () => {
        const value = draft.trim();
        if (!value || items.length >= max || items.some((item) => item.toLowerCase() === value.toLowerCase())) return;
        onChange([...items, value.slice(0, length)]);
        setDraft('');
    };
    return (
        <div className="space-y-2">
            <Label htmlFor={id} className={labelClass}>{label}</Label>
            <div className="flex gap-2">
                <Input id={id} value={draft} maxLength={length} placeholder={placeholder} disabled={disabled || items.length >= max}
                    onChange={(event) => setDraft(event.target.value)}
                    onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); add(); } }} />
                <Button type="button" variant="outline" disabled={disabled || !draft.trim()} onClick={add}><Plus className="h-4 w-4" /> Adicionar</Button>
            </div>
            {items.length > 0 && (
                <ul className="flex flex-wrap gap-2" aria-label={label}>
                    {items.map((item) => (
                        <li key={item} className="flex items-center gap-1 rounded-full border border-border bg-card py-0.5 pl-3 pr-1 ds-type-label text-foreground">
                            {item}
                            <Button type="button" variant="ghost" size="icon-xs" disabled={disabled} aria-label={`Remover ${item}`} onClick={() => onChange(items.filter((entry) => entry !== item))}>
                                <Trash2 className="h-3 w-3" />
                            </Button>
                        </li>
                    ))}
                </ul>
            )}
        </div>
    );
}

const foldText = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
/** Search in Respostas prontas: every word in the title or the text, ignoring accents. */
function faqMatches(item: { question: string; answer: string }, query: string): boolean {
    const words = foldText(query).split(/\s+/).filter(Boolean);
    if (!words.length) return true;
    const haystack = foldText(`${item.question} ${item.answer}`);
    return words.every((word) => haystack.includes(word));
}

/**
 * The virtual assistant's knowledge and behaviour. `stack` (Settings →
 * Assistente) shows every part in one column; `page` (Agente de IA) shows an
 * overview with what is missing and one area at a time.
 */
export function ServiceAgentSettings({ initial, initialDocuments = [], initialLlm = null, organizationName, layout = 'stack', facts, initialArea = 'overview' }: {
    initial: AgentSettings; initialDocuments?: ServiceAgentDocument[]; initialLlm?: ServiceAgentLlmView | null; organizationName?: string;
    layout?: 'stack' | 'page'; facts?: ServiceAgentOverviewFacts; initialArea?: ServiceAgentArea;
}) {
    const paged = layout === 'page';
    const [area, setArea] = useState<ServiceAgentArea>(initialArea);
    const show = (target: ServiceAgentArea) => !paged || area === target;
    const router = useRouter();
    const { can } = usePermissions();
    const canEdit = can('settings:manage_organization');
    const disabled = !canEdit;
    const [settings, setSettings] = useState<AgentSettings>(initial);
    const [saving, setSaving] = useState(false);
    const [documents, setDocuments] = useState<ServiceAgentDocument[]>(initialDocuments);
    const [llm, setLlm] = useState<ServiceAgentLlmView | null>(initialLlm);
    const [faqQuery, setFaqQuery] = useState('');
    const [agentCanBook, setAgentCanBook] = useState(Boolean(facts?.agentCanBook));
    const [savingBook, setSavingBook] = useState(false);
    const toggleBooking = async (enabled: boolean) => {
        setSavingBook(true);
        try {
            const result = await saveAgentCanBook(enabled);
            if (!result.success) { toast.error(result.error); return; }
            setAgentCanBook(result.value);
            toast.success(result.value ? 'O assistente pode marcar consultas.' : 'O agendamento fica com a equipe.');
            router.refresh();
        } catch {
            toast.error('Você não tem permissão para mudar isso.');
        } finally {
            setSavingBook(false);
        }
    };
    const set = <K extends keyof AgentSettings>(key: K, value: AgentSettings[K]) => setSettings((current) => ({ ...current, [key]: value }));

    const preview = useMemo(() => buildServiceAgentInstructions(
        sanitizeServiceAgentSettings(settings), organizationName,
        documents.filter((document) => document.enabled).map((document) => ({ title: document.title, content: `[texto completo do documento: ${document.charCount.toLocaleString('pt-BR')} caracteres]` })),
    ), [settings, organizationName, documents]);
    const rules = serviceAgentFixedRules(settings);

    const updateRow = <K extends 'services' | 'units' | 'faq'>(key: K, index: number, patch: Partial<AgentSettings[K][number]>) =>
        set(key, settings[key].map((row, position) => (position === index ? { ...row, ...patch } : row)) as AgentSettings[K]);
    const removeRow = (key: 'services' | 'units' | 'faq', index: number) =>
        set(key, settings[key].filter((_, position) => position !== index) as never);

    const handleSave = async () => {
        setSaving(true);
        try {
            const result = await saveServiceAgentSettings(settings);
            if (result.success) {
                setSettings(result.value);
                toast.success('Assistente virtual atualizado!');
                router.refresh();
            } else {
                toast.error(result.error);
            }
        } catch {
            toast.error('Você não tem permissão para alterar o assistente virtual.');
        } finally {
            setSaving(false);
        }
    };

    return (
        <div className={paged ? 'grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[13rem_minmax(0,1fr)]' : 'space-y-6'} data-qa-region={paged ? 'agent-workspace' : 'settings-service-agent'}>
            {paged && (
                <nav aria-label="Áreas do agente" className="min-w-0 lg:sticky lg:top-2 lg:self-start">
                    <ul className="flex gap-1 overflow-x-auto pb-1 lg:flex-col lg:overflow-visible lg:pb-0">
                        {SERVICE_AGENT_AREAS.map((item) => {
                            const Icon = AREA_ICONS[item];
                            return (
                                <li key={item} className="shrink-0">
                                    <button type="button" aria-current={area === item ? 'page' : undefined} onClick={() => setArea(item)}
                                        className={cn('focus-ring flex w-full items-center gap-2.5 rounded-[var(--radius-control)] px-3 py-2 text-left ds-type-body transition-colors',
                                            area === item ? 'bg-primary/10 font-semibold text-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground')}>
                                        <Icon aria-hidden="true" className={cn('size-4 shrink-0', area === item && 'text-primary')} />{SERVICE_AGENT_AREA_LABELS[item]}
                                    </button>
                                </li>
                            );
                        }).flatMap((node, index) => SERVICE_AGENT_AREAS[index] === 'guidelines' ? [node, (
                            // Fluxos is its own page, listed here so everything about the assistant is in one place.
                            <li key="flows" className="shrink-0">
                                <Link href="/fluxos" className="focus-ring flex w-full items-center gap-2.5 rounded-[var(--radius-control)] px-3 py-2 text-left ds-type-body text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
                                    <Workflow aria-hidden="true" className="size-4 shrink-0" />Fluxos
                                </Link>
                            </li>
                        )] : [node])}
                    </ul>
                </nav>
            )}
            <div className="min-w-0 space-y-6">
            {!paged && (<>
            <div className="flex items-center gap-3">
                <div className="rounded-[var(--radius-panel)] bg-primary/10 p-2.5"><Bot className="h-5 w-5 text-primary" /></div>
                <div>
                    <h3 className="text-section-title font-black tracking-tight text-foreground">Assistente virtual</h3>
                    <p className="text-metadata-ui font-medium text-muted-foreground">O que o assistente sabe e como ele atende. Use só informações que a organização validou.</p>
                </div>
            </div>

            <p role="status" className="flex items-start gap-2 rounded-[var(--radius-control)] border border-info bg-info-subtle p-3 ds-type-body text-foreground">
                <Info aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
                O assistente ainda não está conectado. Ele começa a responder quando o WhatsApp oficial estiver conectado e a conexão com a IA abaixo estiver testada. Você já pode preparar e revisar o conteúdo.
            </p>
            </>)}

            {paged && area === 'overview' && (
                <ServiceAgentOverview settings={settings} documents={documents} llm={llm} facts={facts ? { ...facts, agentCanBook } : facts} onOpen={setArea} />
            )}

 {show('connection') && <Section icon={BrainCircuit} region="llm" title="Conexão com a IA" description="Qual inteligência artificial responde e com qual chave. Esta parte tem botão de salvar próprio.">
                <ServiceAgentLlm initial={initialLlm} disabled={disabled} onChange={setLlm} />
            </Section>}

            {show('behavior') && <Section icon={UserRound} region="identity" title="Identidade e tom" description="Como o assistente se apresenta.">
                <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                    <div className="space-y-2">
                        <Label htmlFor="agent-name" className={labelClass}>Nome do assistente</Label>
                        <Input id="agent-name" value={settings.assistantName} maxLength={L.name} disabled={disabled} onChange={(event) => set('assistantName', event.target.value)} />
                    </div>
                    <div className="space-y-2">
                        <Label htmlFor="agent-tone" className={labelClass}>Tom de voz</Label>
                        <ThemeSelect id="agent-tone" value={settings.tone} disabled={disabled} onChange={(event) => set('tone', event.target.value as ServiceAgentTone)}>
                            {SERVICE_AGENT_TONES.map((tone) => <option key={tone} value={tone}>{SERVICE_AGENT_TONE_LABELS[tone]}</option>)}
                        </ThemeSelect>
                    </div>
                </div>
                <div className="space-y-2">
                    <Label htmlFor="agent-greeting" className={labelClass}>Saudação inicial</Label>
                    <Textarea id="agent-greeting" rows={2} value={settings.greeting} maxLength={L.greeting} disabled={disabled}
                        placeholder="Ex.: Olá! Sou o assistente virtual. Posso ajudar com horários, unidades e agendamento de avaliação."
                        onChange={(event) => set('greeting', event.target.value)} />
                </div>
                <div className="space-y-2">
                    <Label htmlFor="agent-privacy" className={labelClass}>Aviso de privacidade</Label>
                    <Textarea id="agent-privacy" rows={2} value={settings.privacyNotice} maxLength={L.privacyNotice} disabled={disabled}
                        aria-describedby="agent-privacy-help"
                        placeholder="Ex.: Seus dados são usados só para o seu atendimento, conforme a LGPD. Saiba mais em: (link da política)."
                        onChange={(event) => set('privacyNotice', event.target.value)} />
                    <p id="agent-privacy-help" className="text-metadata-ui text-muted-foreground">Vai junto com a primeira resposta de cada conversa. O texto final deve ser validado pelo jurídico da organização.</p>
                </div>
                <div className="space-y-2">
                    <Label htmlFor="agent-about" className={labelClass}>Sobre a organização</Label>
                    <Textarea id="agent-about" rows={3} value={settings.about} maxLength={L.about} disabled={disabled}
                        placeholder="Quem atende, para quem, abordagem e diferenciais, em poucas frases."
                        onChange={(event) => set('about', event.target.value)} />
                </div>
            </Section>}

            {show('knowledge') && <Section icon={Stethoscope} region="services" title="Serviços e unidades" description="O assistente usa a lista da Agenda. Para mudar, edite lá: vale para a agenda, o assistente e as Respostas prontas.">
                <div className="grid gap-3 md:grid-cols-2">
                    <div className="space-y-2 rounded-[var(--radius-control)] border border-border bg-card p-3">
                        <p className="ds-type-body font-semibold text-foreground">{settings.services.length === 1 ? '1 serviço' : `${settings.services.length} serviços`}</p>
                        {settings.services.length > 0
                            ? <p className="text-metadata-ui text-muted-foreground">{settings.services.map((service) => service.name).join(', ')}</p>
                            : <p className="text-metadata-ui text-muted-foreground">Nenhum serviço cadastrado.</p>}
                        <Button asChild variant="outline" size="sm"><Link href="/settings?tab=scheduling&area=services"><Stethoscope className="h-4 w-4" /> Editar serviços</Link></Button>
                    </div>
                    <div className="space-y-2 rounded-[var(--radius-control)] border border-border bg-card p-3">
                        <p className="ds-type-body font-semibold text-foreground">{settings.units.length === 1 ? '1 unidade' : `${settings.units.length} unidades`}</p>
                        {settings.units.length > 0
                            ? <p className="text-metadata-ui text-muted-foreground">{settings.units.map((unit) => unit.address ? `${unit.name} (${unit.address})` : unit.name).join(', ')}</p>
                            : <p className="text-metadata-ui text-muted-foreground">Nenhuma unidade cadastrada.</p>}
                        <Button asChild variant="outline" size="sm"><Link href="/settings?tab=scheduling&area=units"><Building2 className="h-4 w-4" /> Editar unidades</Link></Button>
                    </div>
                </div>
            </Section>}

            {show('knowledge') && <Section icon={ShieldCheck} region="insurance" title="Planos de saúde" description="O assistente usa os planos da Agenda, com o valor de cada serviço. Para mudar, edite lá.">
                <div className="space-y-2 rounded-[var(--radius-control)] border border-border bg-card p-3">
                    <p className="ds-type-body font-semibold text-foreground">{settings.insurance.length === 0 ? 'Nenhum plano: só particular' : settings.insurance.length === 1 ? '1 plano' : `${settings.insurance.length} planos`}</p>
                    {settings.insurance.length > 0 && <p className="text-metadata-ui text-muted-foreground">{settings.insurance.join(', ')}</p>}
                    <Button asChild variant="outline" size="sm"><Link href="/settings?tab=scheduling&area=plans"><ShieldCheck className="h-4 w-4" /> Editar planos e valores</Link></Button>
                </div>
            </Section>}

            {show('guidelines') && <Section icon={Clock} region="hours" title="Equipe e valores" description="Quando a equipe humana responde e o que o assistente faz quando perguntam preço.">
                <div className="space-y-2">
                    <Label htmlFor="agent-team-hours" className={labelClass}>Horário da equipe humana</Label>
                    <Input id="agent-team-hours" value={settings.teamHours} maxLength={L.teamHours} disabled={disabled} placeholder="Ex.: segunda a sexta, das 8h às 20h" onChange={(event) => set('teamHours', event.target.value)} />
                    <p className="text-metadata-ui text-muted-foreground">O assistente responde 24 horas. Fora deste horário, ele avisa quando a equipe retorna.</p>
                </div>
                <fieldset className="space-y-2">
                    <legend className={labelClass}>Quando perguntarem valores</legend>
                    {SERVICE_AGENT_PRICE_POLICIES.map((policy) => (
                        <label key={policy} className="flex items-center gap-2 ds-type-body text-foreground">
                            <input type="radio" name="agent-price-policy" value={policy} checked={settings.pricePolicy === policy} disabled={disabled}
                                onChange={() => set('pricePolicy', policy as ServiceAgentPricePolicy)} className="size-4 accent-[var(--primary)]" />
                            {SERVICE_AGENT_PRICE_POLICY_LABELS[policy]}
                        </label>
                    ))}
                </fieldset>
            </Section>}

            {show('knowledge') && <Section icon={CircleHelp} region="faq" title="Respostas prontas" description="Textos que a organização validou. A equipe os encontra em Conversas, no botão Respostas prontas, junto com endereços, convênios, serviços e horário cadastrados aqui. Marque os que o assistente também pode usar para responder.">
                {settings.faq.length > 6 && (
                    <div className="space-y-1">
                        <Label htmlFor="faq-search">Buscar resposta pronta</Label>
                        <Input id="faq-search" value={faqQuery} onChange={(event) => setFaqQuery(event.target.value)} placeholder="Título ou trecho do texto" />
                    </div>
                )}
                <ul className="space-y-3">
                    {settings.faq.map((item, index) => !faqMatches(item, faqQuery) ? null : (
                        <li key={index} className="space-y-2 rounded-[var(--radius-control)] border border-border bg-card p-3">
                            <div className="flex gap-2">
                                <Input aria-label={`Título ou pergunta ${index + 1}`} value={item.question} maxLength={L.question} disabled={disabled} placeholder="Título ou pergunta (ex.: Endereços)" onChange={(event) => updateRow('faq', index, { question: event.target.value })} />
                                <Button type="button" variant="ghost" size="icon" disabled={disabled} aria-label={`Remover resposta ${index + 1}`} onClick={() => removeRow('faq', index)}><Trash2 className="h-4 w-4" /></Button>
                            </div>
                            <Textarea aria-label={`Texto da resposta ${index + 1}`} rows={item.answer.length > 300 ? 6 : 3} value={item.answer} maxLength={L.answer} disabled={disabled} placeholder="Texto da resposta" onChange={(event) => updateRow('faq', index, { answer: event.target.value })} />
                            <div className="flex items-center gap-2">
                                <Switch id={`faq-assistant-${index}`} checked={item.assistant !== false} disabled={disabled} onCheckedChange={(checked) => updateRow('faq', index, { assistant: checked })} />
                                <Label htmlFor={`faq-assistant-${index}`} className="font-normal">O assistente de IA também usa esta resposta</Label>
                            </div>
                        </li>
                    ))}
                </ul>
                <Button type="button" variant="outline" disabled={disabled || settings.faq.length >= L.faq} onClick={() => { setFaqQuery(''); set('faq', [...settings.faq, { question: '', answer: '', assistant: true }]); }}>
                    <Plus className="h-4 w-4" /> Adicionar resposta pronta
                </Button>
            </Section>}

            {show('knowledge') && <Section icon={FileText} region="documents" title="Documentos de referência" description="Material da organização que o assistente consulta para responder. Ele não aprende sozinho: usa só o que estiver aqui e na configuração.">
                <ServiceAgentDocuments documents={documents} onChange={setDocuments} disabled={disabled} />
            </Section>}

            {show('guidelines') && <Section icon={ShieldCheck} region="rules" title="Passar para a equipe e regras" description="Quando o assistente chama uma pessoa e o que ele nunca faz.">
                <TagList id="agent-handoff" label="Passar para a equipe quando houver" items={settings.handoffTopics} max={L.handoffTopics} length={L.short} placeholder="Ex.: pedido de reembolso" disabled={disabled} onChange={(items) => set('handoffTopics', items)} />
                <div className="flex items-start justify-between gap-4 rounded-[var(--radius-control)] border border-border bg-card p-3">
                    <div>
                        <Label htmlFor="agent-health" className="ds-type-body font-semibold text-foreground">Organização da área da saúde</Label>
                        <p className="text-metadata-ui text-muted-foreground">Liga as regras de saúde: nada de atendimento clínico e protocolo de crise com CVV e SAMU.</p>
                    </div>
                    <Switch id="agent-health" checked={settings.healthMode} disabled={disabled} onCheckedChange={(checked) => set('healthMode', checked)} />
                </div>
                <div className="flex items-start justify-between gap-4 rounded-[var(--radius-control)] border border-border bg-card p-3" data-qa-region="agent-can-book">
                    <div>
                        <Label htmlFor="agent-can-book" className="ds-type-body font-semibold text-foreground">Marcar consultas sozinho</Label>
                        <p id="agent-can-book-help" className="text-metadata-ui text-muted-foreground">Ligado: o assistente consulta os horários livres, confirma com a pessoa e marca. Desligado: ele passa o agendamento para a equipe. Vale na hora, sem precisar salvar.</p>
                    </div>
                    <span className="flex items-center gap-2">
                        {savingBook && <Loader2 aria-label="Salvando" className="h-4 w-4 animate-spin text-muted-foreground" />}
                        <Switch id="agent-can-book" aria-describedby="agent-can-book-help" checked={agentCanBook} disabled={disabled || savingBook} onCheckedChange={(checked) => void toggleBooking(checked)} />
                    </span>
                </div>
                <fieldset className="space-y-2 rounded-[var(--radius-control)] border border-border bg-card p-3" data-qa-region="agent-appointment-changes" disabled={disabled}>
                    <legend className="px-1 ds-type-body font-semibold text-foreground">Remarcar e cancelar pelo WhatsApp</legend>
                    <p className="text-metadata-ui text-muted-foreground">O assistente confere a consulta marcada, pergunta de qual paciente é quando o telefone tem mais de um e só muda depois do &quot;sim&quot;. Para cancelar, pergunta o motivo e a recepção recebe uma tarefa. Dentro do prazo de cancelamento grátis (Configurações → Agenda → Pagamento), remarcar sempre passa para a recepção; cancelar só depois de avisar a regra de cobrança e a pessoa confirmar.</p>
                    <div className="grid gap-2 md:grid-cols-3">
                        {APPOINTMENT_CHANGE_MODES.map((mode) => (
                            <label key={mode} className={cn('flex cursor-pointer gap-2 rounded-[var(--radius-control)] border p-3 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring',
                                settings.appointmentChanges === mode ? 'border-primary bg-primary/5' : 'border-border')}>
                                <input type="radio" name="agent-appointment-changes" value={mode} checked={settings.appointmentChanges === mode} onChange={() => set('appointmentChanges', mode)} className="mt-1 accent-[var(--primary)]" />
                                <span>
                                    <span className="block ds-type-body font-semibold text-foreground">{APPOINTMENT_CHANGE_MODE_LABELS[mode].name}</span>
                                    <span className="block text-metadata-ui text-muted-foreground">{APPOINTMENT_CHANGE_MODE_LABELS[mode].description}</span>
                                </span>
                            </label>
                        ))}
                    </div>
                    {settings.appointmentChanges === 'auto' && <p role="note" className="text-metadata-ui text-muted-foreground">Enquanto a agenda oficial não estiver ligada, pessoas reais continuam no modo &quot;A recepção aprova&quot;. Só o simulador muda a agenda de teste.</p>}
                </fieldset>
                <div>
                    <p className="flex items-center gap-1.5 text-metadata-ui font-semibold text-muted-foreground"><Lock aria-hidden="true" className="h-3.5 w-3.5" /> Regras obrigatórias (não editáveis)</p>
                    <ul className="mt-2 space-y-1.5">
                        {rules.map((rule) => (
                            <li key={rule} className="flex items-start gap-2 ds-type-body text-foreground"><ShieldCheck aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-success-readable" />{rule}</li>
                        ))}
                    </ul>
                </div>
            </Section>}

            {show('simulator') && <details className="rounded-[var(--radius-panel)] border border-border bg-surface-raised p-4">
                <summary className="focus-ring cursor-pointer rounded-[var(--radius-control)] ds-type-body font-semibold text-foreground">Prévia das instruções do assistente</summary>
                <p className="mt-2 text-metadata-ui text-muted-foreground">É o texto que o assistente vai receber; os documentos em uso entram completos no lugar indicado. Revise com a equipe antes de ligar o canal.</p>
                <pre data-qa-agent-preview="" tabIndex={0} className="focus-ring mt-3 max-h-96 overflow-auto whitespace-pre-wrap rounded-[var(--radius-control)] border border-border bg-card p-3 ds-type-label text-foreground">{preview}</pre>
            </details>}

            {show('simulator') && <Section icon={MessagesSquare} region="test" title="Testar o assistente" description="Converse com o assistente aqui dentro antes de ligar o WhatsApp. Usa a configuração desta tela, mesmo sem salvar, e os documentos em uso. Ele ainda não consulta a agenda.">
                <ServiceAgentTestChat settings={settings} ready={Boolean(llm?.hasKey && llm.encryptionReady)} disabled={disabled} />
            </Section>}

            {(!paged || SAVED_AREAS.includes(area)) && (
                <div className={cn('flex justify-end pt-2', paged && 'sticky bottom-0 -mx-1 rounded-[var(--radius-panel)] border border-border bg-card/95 p-2 backdrop-blur')}>
                    <Button onClick={handleSave} disabled={saving || disabled} size="lg">
                        {saving ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : <Save className="mr-2 h-4 w-4" />}
                        {paged ? 'Salvar alterações' : 'Salvar assistente'}
                    </Button>
                </div>
            )}
            </div>
        </div>
    );
}
