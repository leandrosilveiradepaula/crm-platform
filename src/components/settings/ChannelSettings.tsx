'use client';

import { useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { CheckCircle2, Copy, ExternalLink, FlaskConical, Globe, KeyRound, MessageSquareText, Loader2, MessageCircle, PlugZap, RefreshCw, Save, Send, Trash2, XCircle } from 'lucide-react';
import { Switch } from '@/components/ui/switch';
import { getWebChatSettings, saveWebChatSettings } from '@/app/(dashboard)/settings/webchat-actions';
import { DEFAULT_WEBCHAT_SETTINGS, WEBCHAT_LIMITS, webChatEmbedCode, type WebChatSettings } from '@/config/webchat';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
    getFirstContactSettings, removeWhatsAppConnection, saveFirstContactSettings, saveWhatsAppConnection, simulateWhatsAppMessage, testWhatsAppConnection,
} from '@/app/(dashboard)/settings/channel-actions';
import { DEFAULT_FIRST_CONTACT, WHATSAPP_WEBHOOK_PATH, firstContactText, type FirstContactSettings } from '@/config/whatsapp';
import type { ChannelView } from '@/config/channels';
import { ProfessionalAudioSimulator } from './ProfessionalAudioSimulator';
import { EvolutionConnection } from './EvolutionConnection';

const labelClass = 'text-muted-foreground text-metadata-ui font-semibold tracking-normal';
const when = (iso: string) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

const EMPTY_VIEW: ChannelView = {
    externalId: null, displayName: null, hasAppSecret: false, hasAccessToken: false, tokenHint: null,
    verifyToken: null, enabled: false, encryptionReady: false, lastEventAt: null, lastTest: null,
};

function Panel({ id, icon: Icon, title, description, status, children }: { id: string; icon: typeof MessageCircle; title: string; description: string; status?: ReactNode; children: ReactNode }) {
    return (
        <section aria-labelledby={`${id}-title`} data-qa-channel={id} className="space-y-4 rounded-[var(--radius-panel)] border border-border bg-surface-raised p-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="flex items-start gap-3">
                    <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary"><Icon className="h-4 w-4" /></span>
                    <div className="min-w-0">
                        <h4 id={`${id}-title`} className="ds-type-body font-semibold text-foreground">{title}</h4>
                        <p className="text-metadata-ui text-muted-foreground">{description}</p>
                    </div>
                </div>
                {status}
            </div>
            {children}
        </section>
    );
}

/** A value the administrator pastes into Meta's panel, with a copy button. */
function CopyField({ id, label, value, help }: { id: string; label: string; value: string; help: string }) {
    const copy = async () => {
        try { await navigator.clipboard.writeText(value); toast.success(`${label} copiado.`); }
        catch { toast.error('Não foi possível copiar. Selecione o texto e copie.'); }
    };
    return (
        <div className="min-w-0 space-y-2">
            <Label htmlFor={id} className={labelClass}>{label}</Label>
            <div className="flex gap-2">
                <Input id={id} value={value} readOnly className="min-w-0 font-mono" aria-describedby={`${id}-help`} onFocus={(event) => event.target.select()} />
                <Button type="button" variant="outline" size="icon" aria-label={`Copiar ${label.toLowerCase()}`} onClick={() => void copy()}>
                    <Copy className="h-4 w-4" />
                </Button>
            </div>
            <p id={`${id}-help`} className="text-metadata-ui text-muted-foreground">{help}</p>
        </div>
    );
}

function SecretInput({ id, label, saved, placeholder, value, disabled, onChange }: { id: string; label: string; saved: string | null; placeholder: string; value: string; disabled: boolean; onChange: (value: string) => void }) {
    return (
        <div className="space-y-2">
            <Label htmlFor={id} className={labelClass}>{label}</Label>
            <div className="relative">
                <KeyRound aria-hidden="true" className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                <Input id={id} type="password" autoComplete="off" spellCheck={false} value={value} disabled={disabled}
                    placeholder={saved || placeholder} onChange={(event) => onChange(event.target.value.trim())} className="pl-9" />
            </div>
        </div>
    );
}

/** Settings → Canais → WhatsApp: the organization's official number (Cloud API). */
function WhatsAppConnection({ initial }: { initial: ChannelView | null }) {
    const [view, setView] = useState<ChannelView>(initial ?? EMPTY_VIEW);
    const [numberId, setNumberId] = useState(view.externalId || '');
    const [appSecret, setAppSecret] = useState('');
    const [accessToken, setAccessToken] = useState('');
    const [busy, setBusy] = useState<'save' | 'test' | 'remove' | null>(null);
    const [origin, setOrigin] = useState('');
    useEffect(() => { setOrigin(window.location.origin); }, []);
    const connected = Boolean(view.externalId && view.hasAppSecret && view.hasAccessToken);
    const blocked = !view.encryptionReady;

    const run = async <T,>(kind: NonNullable<typeof busy>, action: () => Promise<T>, done: (value: T) => void) => {
        setBusy(kind);
        try { done(await action()); }
        catch { toast.error('Você não tem permissão para alterar os canais, ou o servidor não respondeu.'); }
        finally { setBusy(null); }
    };
    const save = () => run('save', () => saveWhatsAppConnection({ phoneNumberId: numberId, appSecret: appSecret || undefined, accessToken: accessToken || undefined }), (result) => {
        if (!result.success) { toast.error(result.error); return; }
        setView(result.value); setAppSecret(''); setAccessToken('');
        toast.success('Conexão salva. Agora cadastre o webhook na Meta e teste.');
    });
    const test = () => run('test', testWhatsAppConnection, (result) => {
        if (!result.success) { toast.error(result.error); return; }
        setView(result.value);
        if (result.value.lastTest?.ok) toast.success(result.value.lastTest.message); else toast.error(result.value.lastTest?.message || 'Teste sem resposta.');
    });
    const remove = () => run('remove', removeWhatsAppConnection, (result) => {
        if (!result.success) { toast.error(result.error); return; }
        setView(result.value); setNumberId('');
        toast.success('WhatsApp desligado. Novas mensagens não entram mais.');
    });

    const status = connected
        ? <span className="inline-flex items-center gap-1.5 self-start rounded-full bg-success-subtle px-2.5 py-1 text-metadata-ui font-semibold text-success-readable"><CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5" /> Conectado</span>
        : <span className="inline-flex items-center gap-1.5 self-start rounded-full bg-muted px-2.5 py-1 text-metadata-ui font-semibold text-muted-foreground"><PlugZap aria-hidden="true" className="h-3.5 w-3.5" /> Não conectado</span>;

    return (
        <Panel id="whatsapp" icon={MessageCircle} title="WhatsApp oficial" status={status}
            description="A primeira mensagem de um número novo cria o lead em Novo contato e abre a conversa na central. Se veio de um anúncio do Instagram ou do Facebook, o anúncio fica como origem do lead.">
            {!view.encryptionReady && (
                <p role="status" className="rounded-[var(--radius-control)] border border-warning bg-warning-subtle p-3 text-metadata-ui text-foreground">
                    O servidor ainda não tem a chave de criptografia (variável CRM_SECRETS_KEY). Sem ela, o CRM não guarda as chaves do WhatsApp. Peça a quem cuida da hospedagem para configurar.
                </p>
            )}
            <details className="group rounded-[var(--radius-control)] border border-border bg-card" open={!connected && Boolean(numberId)}>
                <summary className="focus-ring cursor-pointer rounded-[var(--radius-control)] px-3 py-2 ds-type-body font-medium text-foreground">
                    {connected ? 'Dados técnicos da conexão' : 'Como conectar o número'} <span className="font-normal text-muted-foreground">· passo a passo e dados da Meta</span>
                </summary>
                <div className="space-y-4 border-t border-border p-3">
                <ol className="list-decimal space-y-1 pl-5 text-metadata-ui text-foreground">
                    <li>No app da Meta da organização, adicione o produto WhatsApp e o número oficial.</li>
                    <li>Preencha o ID do número, a chave secreta do app e um token permanente de usuário do sistema, e salve.</li>
                    <li>Na Meta, em WhatsApp, Configuração, cadastre o endereço e o token de verificação abaixo e assine o campo messages.</li>
                    <li>Teste a conexão e mande uma mensagem para o número.</li>
                </ol>
                <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                    <div className="space-y-2">
                        <Label htmlFor="whatsapp-number" className={labelClass}>ID do número de telefone</Label>
                        <Input id="whatsapp-number" inputMode="numeric" autoComplete="off" value={numberId} maxLength={32} disabled={blocked}
                            placeholder="Ex.: 109876543210987" onChange={(event) => setNumberId(event.target.value.replace(/\D/g, ''))} />
                    </div>
                    <SecretInput id="whatsapp-secret" label="Chave secreta do app" saved={view.hasAppSecret ? 'Chave salva' : null} placeholder="32 letras e números"
                        value={appSecret} disabled={blocked} onChange={setAppSecret} />
                    <SecretInput id="whatsapp-token" label="Token de acesso" saved={view.hasAccessToken ? `Token salvo, final ${view.tokenHint}` : null} placeholder="EAAG..."
                        value={accessToken} disabled={blocked} onChange={setAccessToken} />
                </div>
                <p className="text-metadata-ui text-muted-foreground">As chaves ficam cifradas no servidor e nunca aparecem de novo. Para trocar, digite a nova e salve.</p>
                {view.verifyToken && (
                    <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                        <CopyField id="whatsapp-webhook" label="Endereço do webhook" value={`${origin}${WHATSAPP_WEBHOOK_PATH}`} help="URL de retorno de chamada no painel da Meta." />
                        <CopyField id="whatsapp-verify" label="Token de verificação" value={view.verifyToken} help="Gerado pelo CRM só para esta organização." />
                    </div>
                )}
                    <div className="flex justify-end">
                        <Button type="button" disabled={blocked || busy !== null || !numberId} onClick={() => void save()}>
                            {busy === 'save' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Salvar conexão
                        </Button>
                    </div>
                </div>
            </details>
            <div className="flex flex-col gap-3 rounded-[var(--radius-control)] border border-border bg-card p-3 lg:flex-row lg:items-center lg:justify-between">
                <div role="status" className="space-y-1">
                    <p className="flex items-center gap-2 ds-type-body text-foreground">
                        {view.lastTest ? (view.lastTest.ok
                            ? <CheckCircle2 aria-hidden="true" className="h-4 w-4 shrink-0 text-success-readable" />
                            : <XCircle aria-hidden="true" className="h-4 w-4 shrink-0 text-destructive-readable" />) : <PlugZap aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground" />}
                        {view.lastTest
                            ? `${view.lastTest.message}${view.displayName ? ` ${view.displayName}.` : ''} (${when(view.lastTest.at)})`
                            : connected ? 'Conexão salva, ainda não testada.' : 'Nenhum número conectado.'}
                    </p>
                    <p className="text-metadata-ui text-muted-foreground">
                        {view.lastEventAt ? `Última mensagem recebida em ${when(view.lastEventAt)}.` : 'Nenhuma mensagem recebida ainda.'}
                    </p>
                </div>
                <div className="flex flex-wrap gap-2">
                    {connected && (
                        <Button type="button" variant="outline" disabled={busy !== null} onClick={() => void remove()}>
                            {busy === 'remove' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />} Desligar
                        </Button>
                    )}
                    <Button type="button" variant="outline" disabled={!connected || busy !== null} onClick={() => void test()}>
                        {busy === 'test' ? <Loader2 className="h-4 w-4 animate-spin" /> : <PlugZap className="h-4 w-4" />} Testar conexão
                    </Button>
                </div>
            </div>
        </Panel>
    );
}

/** Settings → Canais → Simulador: a contact writes without the real WhatsApp. */
function WhatsAppSimulator() {
    const [name, setName] = useState('');
    const [message, setMessage] = useState('Oi! Vi o anúncio no Instagram. Vocês atendem adolescentes?');
    const [fromAd, setFromAd] = useState(true);
    const [busy, setBusy] = useState(false);
    const [last, setLast] = useState<{ leadCreated: boolean; agent: string } | null>(null);

    const send = async () => {
        setBusy(true);
        try {
            const result = await simulateWhatsAppMessage({ name, message, fromInstagramAd: fromAd });
            if (!result.success) { toast.error(result.error); return; }
            setLast(result.value);
            toast.success('Mensagem simulada recebida. Veja na central de atendimento.');
        } catch {
            toast.error('Você não tem permissão para usar o simulador.');
        } finally { setBusy(false); }
    };

    const agentText = last?.agent === 'replied' ? 'O assistente respondeu.'
        : last?.agent === 'handed_over' ? 'O assistente passou a conversa para a equipe (sem chave de IA salva, ele sempre passa).'
            : 'A conversa está com a equipe.';

    return (
        <Panel id="simulator" icon={FlaskConical} title="Simulador de WhatsApp"
            description="Teste o caminho completo sem o número oficial: o contato manda a primeira mensagem, o lead nasce no quadro, a conversa abre na central e o assistente responde. Nada sai do CRM.">
            <div className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
                <div className="space-y-2">
                    <Label htmlFor="sim-name" className={labelClass}>Nome do contato</Label>
                    <Input id="sim-name" value={name} maxLength={80} placeholder="Ex.: Ana Souza" onChange={(event) => setName(event.target.value)} />
                </div>
                <div className="space-y-2">
                    <Label htmlFor="sim-message" className={labelClass}>Primeira mensagem</Label>
                    <Textarea id="sim-message" rows={2} value={message} maxLength={1000} onChange={(event) => setMessage(event.target.value)} />
                </div>
            </div>
            <div className="flex items-center gap-2">
                <Checkbox id="sim-ad" checked={fromAd} onCheckedChange={(checked) => setFromAd(checked === true)} />
                <Label htmlFor="sim-ad" className="ds-type-body text-foreground">Veio de um anúncio do Instagram</Label>
            </div>
            <div className="flex flex-col gap-3 rounded-[var(--radius-control)] border border-border bg-card p-3 sm:flex-row sm:items-center sm:justify-between">
                <p role="status" className="ds-type-body text-foreground">
                    {last
                        ? <>{last.leadCreated ? 'Lead criado em Novo contato. ' : ''}{agentText} <Link href="/atendimento" className="font-medium text-primary underline-offset-4 hover:underline">Abrir a central</Link></>
                        : 'A conversa aparece na central marcada como simulada. Lá dá para continuar escrevendo como o contato.'}
                </p>
                <Button type="button" disabled={busy || !message.trim()} onClick={() => void send()}>
                    {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Simular mensagem
                </Button>
            </div>
        </Panel>
    );
}

/** The approved template the team sends to a lead registered by hand. */
function FirstContactTemplate() {
    const [form, setForm] = useState<FirstContactSettings>(DEFAULT_FIRST_CONTACT);
    const [loaded, setLoaded] = useState(false);
    const [busy, setBusy] = useState(false);

    useEffect(() => {
        let alive = true;
        getFirstContactSettings().then((value) => { if (alive) { setForm(value); setLoaded(true); } }).catch(() => setLoaded(true));
        return () => { alive = false; };
    }, []);

    const save = async () => {
        setBusy(true);
        try {
            const result = await saveFirstContactSettings(form);
            if (!result.success) { toast.error(result.error); return; }
            setForm(result.value);
            toast.success('Modelo de primeira mensagem salvo.');
        } catch {
            toast.error('Você não tem permissão para alterar os canais.');
        } finally { setBusy(false); }
    };

    return (
        <Panel id="first-contact" icon={MessageSquareText} title="Primeira mensagem para quem foi cadastrado à mão"
            description="Fora da conversa iniciada pelo contato, o WhatsApp só aceita modelos aprovados pela Meta. Crie o modelo no WhatsApp Manager (categoria Utilidade ou Marketing) e informe aqui o nome exato. A ficha do lead ganha o botão Enviar WhatsApp."
            status={form.templateName ? <span className="ds-type-label text-success-readable">Configurado</span> : <span className="ds-type-label text-muted-foreground">Não configurado</span>}>
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="space-y-2">
                    <Label htmlFor="first-contact-name" className={labelClass}>Nome do modelo</Label>
                    <Input id="first-contact-name" value={form.templateName ?? ''} maxLength={512} placeholder="Ex.: primeiro_contato" disabled={!loaded}
                        onChange={(event) => setForm({ ...form, templateName: event.target.value })} />
                </div>
                <div className="space-y-2">
                    <Label htmlFor="first-contact-language" className={labelClass}>Idioma do modelo</Label>
                    <Input id="first-contact-language" value={form.templateLanguage} maxLength={6} placeholder="pt_BR" disabled={!loaded}
                        onChange={(event) => setForm({ ...form, templateLanguage: event.target.value })} />
                </div>
            </div>
            <div className="space-y-2">
                <Label htmlFor="first-contact-text" className={labelClass}>Texto aprovado (para mostrar na conversa)</Label>
                <Textarea id="first-contact-text" rows={3} maxLength={1024} disabled={!loaded} value={form.text ?? ''}
                    placeholder="Ex.: Olá, {{1}}! Aqui é da recepção. Podemos ajudar a marcar o seu primeiro atendimento?"
                    onChange={(event) => setForm({ ...form, text: event.target.value })} />
            </div>
            <div className="flex items-center gap-2">
                <Checkbox id="first-contact-with-name" checked={form.withName} disabled={!loaded} onCheckedChange={(checked) => setForm({ ...form, withName: checked === true })} />
                <Label htmlFor="first-contact-with-name" className="ds-type-body text-foreground">O modelo tem uma variável {'{{1}}'} com o primeiro nome da pessoa</Label>
            </div>
            <div className="flex flex-col gap-3 rounded-[var(--radius-control)] border border-border bg-card p-3 sm:flex-row sm:items-center sm:justify-between">
                <p className="ds-type-body text-foreground"><span className="text-muted-foreground">Prévia: </span>{form.templateName ? firstContactText({ ...form, text: form.text || null }, 'Ana Souza') : 'informe o nome do modelo.'}</p>
                <Button type="button" disabled={busy || !loaded} onClick={() => void save()}>
                    {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Salvar modelo
                </Button>
            </div>
        </Panel>
    );
}

/** Settings → Canais: where contacts arrive from. */
/** Chat do site: on/off, the window's texts and the code to paste on the clinic's site. */
function WebChatPanel() {
    const [settings, setSettings] = useState<WebChatSettings | null>(null);
    const [draft, setDraft] = useState<WebChatSettings>(DEFAULT_WEBCHAT_SETTINGS);
    const [saving, setSaving] = useState(false);
    const [origin, setOrigin] = useState('');

    useEffect(() => {
        let alive = true;
        getWebChatSettings().then((value) => { if (alive) { setOrigin(window.location.origin); setSettings(value); setDraft(value); } }).catch(() => { if (alive) setSettings(DEFAULT_WEBCHAT_SETTINGS); });
        return () => { alive = false; };
    }, []);

    const save = async (patch: Partial<WebChatSettings> = {}, newKey = false) => {
        setSaving(true);
        const result = await saveWebChatSettings({ ...draft, ...patch }, newKey);
        setSaving(false);
        if (!result.success) { toast.error(result.error); return; }
        setSettings(result.value);
        setDraft(result.value);
        toast.success(newKey ? 'Novo código gerado. Troque o código no site.' : result.value.enabled ? 'Chat do site salvo e ligado.' : 'Chat do site salvo.');
    };

    const on = Boolean(settings?.enabled);
    return (
        <Panel id="channel-webchat" icon={Globe} title="Chat do site" description="Uma janela de conversa no site da clínica. As mensagens chegam em Conversas; o assistente responde primeiro e a equipe pode assumir."
            status={<span className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 ds-type-label font-semibold ${on ? 'bg-success/10 text-success-readable' : 'bg-muted text-muted-foreground'}`}>{on ? 'Ligado' : 'Desligado'}</span>}>
            {!settings ? <p className="text-metadata-ui text-muted-foreground">Carregando...</p> : (
                <div className="space-y-4">
                    <label className="flex items-center gap-2 ds-type-body text-foreground">
                        <Switch checked={draft.enabled} disabled={saving} onCheckedChange={(checked) => setDraft((current) => ({ ...current, enabled: checked }))} aria-label="Ligar o chat do site" />
                        Ligar o chat do site
                    </label>
                    <div className="grid gap-4 sm:grid-cols-2">
                        <div className="space-y-2">
                            <Label htmlFor="webchat-title" className={labelClass}>Título da janela</Label>
                            <Input id="webchat-title" value={draft.title} maxLength={WEBCHAT_LIMITS.title} onChange={(event) => setDraft((current) => ({ ...current, title: event.target.value }))} />
                        </div>
                        <label className="flex items-center gap-2 self-end ds-type-body text-foreground">
                            <Checkbox checked={draft.askPhone} onCheckedChange={(checked) => setDraft((current) => ({ ...current, askPhone: checked === true }))} />
                            Pedir o WhatsApp da pessoa (opcional para ela)
                        </label>
                    </div>
                    <div className="space-y-2">
                        <Label htmlFor="webchat-greeting" className={labelClass}>Primeira mensagem</Label>
                        <Textarea id="webchat-greeting" rows={2} value={draft.greeting} maxLength={WEBCHAT_LIMITS.greeting} onChange={(event) => setDraft((current) => ({ ...current, greeting: event.target.value }))} />
                    </div>
                    <div className="flex flex-wrap gap-2">
                        <Button type="button" onClick={() => void save()} disabled={saving}>{saving ? <Loader2 className="animate-spin" /> : <Save />} Salvar</Button>
                        {settings.key && settings.enabled && origin && (
                            <Button asChild variant="outline"><a href={`${origin}/chat/${settings.key}`} target="_blank" rel="noreferrer"><ExternalLink /> Abrir o chat</a></Button>
                        )}
                        {settings.key && (
                            <Button type="button" variant="ghost" onClick={() => void save({}, true)} disabled={saving}><RefreshCw /> Gerar novo código</Button>
                        )}
                    </div>
                    {settings.key && origin && (
                        <CopyField id="webchat-embed" label="Código para o site" value={webChatEmbedCode(origin, settings.key)}
                            help="Cole antes de </body> em todas as páginas do site. Um botão “Fale conosco” abre a conversa no canto da tela." />
                    )}
                </div>
            )}
        </Panel>
    );
}

export function ChannelSettings({ initialWhatsApp, canManage, children }: { initialWhatsApp: ChannelView | null; canManage: boolean; children?: ReactNode }) {
    return (
        <div className="space-y-6" data-qa-region="channel-settings">
            <div>
                <h3 className="ds-type-section-title text-foreground">Canais</h3>
                <p className="text-metadata-ui text-muted-foreground">Por onde os contatos chegam. Anúncios do Instagram levam para o WhatsApp, e é lá que o lead nasce.</p>
            </div>
            {canManage ? (
                <>
                    <EvolutionConnection />
                    <WhatsAppConnection initial={initialWhatsApp} />
                    <FirstContactTemplate />
                    <WebChatPanel />
                    {children}
                    <div className="space-y-1 border-t border-border pt-6">
                        <h3 className="ds-type-section-title text-foreground">Testes</h3>
                        <p className="text-metadata-ui text-muted-foreground">Simule mensagens sem o número oficial. Nada sai do CRM.</p>
                    </div>
                    <WhatsAppSimulator />
                    <ProfessionalAudioSimulator />
                </>
            ) : (
                <>
                    <p role="status" className="rounded-[var(--radius-control)] border border-border bg-surface-subtle p-3 text-metadata-ui text-foreground">
                        Só administradores podem ver e alterar os canais.
                    </p>
                    {children}
                </>
            )}
        </div>
    );
}
