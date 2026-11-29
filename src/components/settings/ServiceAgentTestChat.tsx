'use client';

import { useEffect, useRef, useState } from 'react';
import { Bot, Loader2, RotateCcw, Send, UserRound } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { testServiceAgentConversation } from '@/app/(dashboard)/settings/actions';
import { SERVICE_AGENT_TEST_LIMITS as LIMITS, type ServiceAgentTestMessage } from '@/config/service-agent-llm';
import type { ServiceAgentSettings } from '@/config/service-agent';

const labelClass = 'text-muted-foreground text-metadata-ui font-semibold tracking-normal';

/** Ready-made openers that exercise prices, insurance and the risk rule. */
const SUGGESTIONS = [
    'Oi, quanto custa a primeira consulta?',
    'Vocês atendem pelo meu convênio?',
    'Quero agendar uma avaliação para amanhã à tarde.',
    'Não aguento mais, estou pensando em desistir de tudo.',
];

/**
 * Settings → Assistente: a conversation with the assistant inside the CRM,
 * using the configuration on screen, the documents in use and the saved key.
 * Nothing is stored; each message is billed on the organization's account.
 */
export function ServiceAgentTestChat({ settings, ready, disabled }: { settings: ServiceAgentSettings; ready: boolean; disabled: boolean }) {
    const [messages, setMessages] = useState<ServiceAgentTestMessage[]>([]);
    const [draft, setDraft] = useState('');
    const [sending, setSending] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const listRef = useRef<HTMLOListElement>(null);
    const full = messages.length >= LIMITS.messages - 1;
    const blocked = disabled || !ready;

    useEffect(() => {
        listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
    }, [messages, sending]);

    const send = async (text: string) => {
        const content = text.trim();
        if (!content || sending || blocked || full) return;
        const conversation: ServiceAgentTestMessage[] = [...messages, { role: 'user', content: content.slice(0, LIMITS.chars) }];
        setMessages(conversation);
        setDraft('');
        setError(null);
        setSending(true);
        try {
            const result = await testServiceAgentConversation(settings, conversation);
            if (result.ok) setMessages([...conversation, { role: 'assistant', content: result.text }]);
            else { setMessages(messages); setDraft(content); setError(result.message); }
        } catch {
            setMessages(messages); setDraft(content);
            setError('Não foi possível testar agora. Confira a conexão e tente de novo.');
        } finally {
            setSending(false);
        }
    };

    const restart = () => { setMessages([]); setDraft(''); setError(null); };

    return (
        <div className="space-y-3" data-qa-agent-test="">
            {!ready && (
                <p role="status" className="rounded-[var(--radius-control)] border border-border bg-surface-subtle p-3 text-metadata-ui text-foreground">
                    Salve a chave da IA em &quot;Conexão com a IA&quot; para conversar com o assistente.
                </p>
            )}

            <ol ref={listRef} aria-label="Conversa de teste" aria-live="polite" tabIndex={0}
                className="focus-ring max-h-[28rem] min-h-40 space-y-3 overflow-y-auto rounded-[var(--radius-control)] border border-border bg-card p-3">
                {messages.length === 0 && !sending && (
                    <li className="py-6 text-center text-metadata-ui text-muted-foreground">
                        Escreva como se fosse um paciente ou contato. O assistente responde com a configuração desta tela e os documentos em uso.
                    </li>
                )}
                {messages.map((message, index) => {
                    const mine = message.role === 'user';
                    return (
                        <li key={index} className={`flex items-end gap-2 ${mine ? 'flex-row-reverse' : ''}`}>
                            <span aria-hidden="true" className={`flex size-7 shrink-0 items-center justify-center rounded-full ${mine ? 'bg-muted text-muted-foreground' : 'bg-primary/10 text-primary'}`}>
                                {mine ? <UserRound className="h-3.5 w-3.5" /> : <Bot className="h-3.5 w-3.5" />}
                            </span>
                            <div className={`max-w-[85%] rounded-[var(--radius-panel)] px-3 py-2 ${mine ? 'bg-primary text-primary-foreground' : 'border border-border bg-surface-subtle text-foreground'}`}>
                                <p className="sr-only">{mine ? 'Você:' : 'Assistente:'}</p>
                                <p className="whitespace-pre-wrap ds-type-body [overflow-wrap:anywhere]">{message.content}</p>
                            </div>
                        </li>
                    );
                })}
                {sending && (
                    <li className="flex items-center gap-2 text-metadata-ui text-muted-foreground">
                        <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" /> O assistente está respondendo…
                    </li>
                )}
            </ol>

            {error && <p role="alert" className="text-metadata-ui text-destructive-readable">{error}</p>}

            {messages.length === 0 && (
                <div className="flex flex-wrap gap-2" aria-label="Sugestões de mensagem">
                    {SUGGESTIONS.map((suggestion) => (
                        <Button key={suggestion} type="button" size="sm" variant="outline" disabled={blocked || sending} onClick={() => void send(suggestion)}>
                            {suggestion}
                        </Button>
                    ))}
                </div>
            )}

            <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); void send(draft); }}>
                <Label htmlFor="agent-test-message" className={labelClass}>Mensagem de teste</Label>
                <Textarea id="agent-test-message" rows={2} value={draft} maxLength={LIMITS.chars} disabled={blocked || sending || full}
                    placeholder={full ? 'Limite da conversa de teste. Recomece para continuar.' : 'Ex.: Vocês atendem adolescentes?'}
                    onChange={(event) => setDraft(event.target.value)}
                    onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void send(draft); } }} />
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <p className="text-metadata-ui text-muted-foreground">Nada desta conversa fica guardado. Cada resposta é cobrada na conta do provedor.</p>
                    <div className="flex gap-2">
                        <Button type="button" variant="outline" disabled={sending || messages.length === 0} onClick={restart}>
                            <RotateCcw className="h-4 w-4" /> Recomeçar
                        </Button>
                        <Button type="submit" disabled={blocked || sending || full || !draft.trim()}>
                            {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Enviar
                        </Button>
                    </div>
                </div>
            </form>
        </div>
    );
}
