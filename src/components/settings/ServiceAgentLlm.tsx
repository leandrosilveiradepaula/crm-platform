'use client';

import { useState } from 'react';
import { CheckCircle2, KeyRound, Loader2, PlugZap, Save, Trash2, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ThemeSelect } from '@/components/ui/theme/ThemeComponents';
import { removeServiceAgentLlmKey, saveServiceAgentLlm, testServiceAgentLlm } from '@/app/(dashboard)/settings/actions';
import {
    SERVICE_AGENT_LLM_DEFAULT, SERVICE_AGENT_LLM_DEFAULT_MODELS, SERVICE_AGENT_LLM_EFFORTS, SERVICE_AGENT_LLM_EFFORT_LABELS, SERVICE_AGENT_LLM_KEY_PLACEHOLDERS,
    SERVICE_AGENT_LLM_MODELS, SERVICE_AGENT_LLM_PROVIDERS, SERVICE_AGENT_LLM_PROVIDER_LABELS,
    type ServiceAgentLlmEffort, type ServiceAgentLlmProvider, type ServiceAgentLlmView,
} from '@/config/service-agent-llm';

const labelClass = 'text-muted-foreground text-metadata-ui font-semibold tracking-normal';

const EMPTY_VIEW: ServiceAgentLlmView = {
    ...SERVICE_AGENT_LLM_DEFAULT, hasKey: false, keyHint: null, encryptionReady: false, lastTest: null,
};

/** Settings → Assistente: which AI answers and with which key. */
export function ServiceAgentLlm({ initial, disabled, onChange }: { initial: ServiceAgentLlmView | null; disabled: boolean; onChange?: (view: ServiceAgentLlmView) => void }) {
    const [view, setViewState] = useState<ServiceAgentLlmView>(initial ?? EMPTY_VIEW);
    const setView = (next: ServiceAgentLlmView) => { setViewState(next); onChange?.(next); };
    const [provider, setProvider] = useState<ServiceAgentLlmProvider>(view.provider);
    const [model, setModel] = useState(view.model);
    const [effort, setEffort] = useState<ServiceAgentLlmEffort>(view.effort);
    const [apiKey, setApiKey] = useState('');
    const [busy, setBusy] = useState<'save' | 'test' | 'remove' | null>(null);
    const models = SERVICE_AGENT_LLM_MODELS[provider];
    /** The saved key belongs to the saved provider; another provider needs its own key. */
    const switching = provider !== view.provider;
    const keySaved = view.hasKey && !switching;
    const chooseProvider = (next: ServiceAgentLlmProvider) => {
        setProvider(next);
        setModel(next === view.provider ? view.model : SERVICE_AGENT_LLM_DEFAULT_MODELS[next]);
    };
    const selected = models.find((option) => option.id === model);
    const blocked = disabled || !view.encryptionReady;

    const save = async () => {
        setBusy('save');
        try {
            const result = await saveServiceAgentLlm({ provider, model, effort, apiKey: apiKey || undefined });
            if (result.success) { setView(result.value); setProvider(result.value.provider); setModel(result.value.model); setApiKey(''); toast.success(apiKey ? 'Chave salva. Agora teste a conexão.' : 'Conexão atualizada.'); }
            else toast.error(result.error);
        } catch {
            toast.error('Você não tem permissão para alterar a conexão com a IA.');
        } finally { setBusy(null); }
    };

    const test = async () => {
        setBusy('test');
        try {
            const result = await testServiceAgentLlm();
            setView(result.value);
            if (result.ok) toast.success(result.message); else toast.error(result.message);
        } catch {
            toast.error('Não foi possível testar agora.');
        } finally { setBusy(null); }
    };

    const remove = async () => {
        setBusy('remove');
        try {
            const result = await removeServiceAgentLlmKey();
            if (result.success) { setView(result.value); toast.success('Chave removida.'); } else toast.error(result.error);
        } catch {
            toast.error('Não foi possível remover a chave.');
        } finally { setBusy(null); }
    };

    return (
        <div className="space-y-4" data-qa-agent-llm="">
            {!view.encryptionReady && (
                <p role="status" className="rounded-[var(--radius-control)] border border-warning bg-warning-subtle p-3 text-metadata-ui text-foreground">
                    O servidor ainda não tem a chave de criptografia (variável CRM_SECRETS_KEY). Sem ela, o CRM não guarda chaves de IA. Peça a quem cuida da hospedagem para configurar.
                </p>
            )}
            <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                <div className="space-y-2">
                    <Label htmlFor="agent-llm-provider" className={labelClass}>Provedor</Label>
                    <ThemeSelect id="agent-llm-provider" value={provider} disabled={disabled || busy !== null} onChange={(event) => chooseProvider(event.target.value as ServiceAgentLlmProvider)}>
                        {SERVICE_AGENT_LLM_PROVIDERS.map((option) => <option key={option} value={option}>{SERVICE_AGENT_LLM_PROVIDER_LABELS[option]}</option>)}
                    </ThemeSelect>
                    {switching && view.hasKey && <p className="text-metadata-ui text-foreground">Cole a chave da {provider === 'openai' ? 'OpenAI' : 'Anthropic'} e salve. A chave atual será substituída.</p>}
                </div>
                <div className="space-y-2">
                    <Label htmlFor="agent-llm-model" className={labelClass}>Modelo</Label>
                    <ThemeSelect id="agent-llm-model" value={model} disabled={disabled} onChange={(event) => setModel(event.target.value)}>
                        {models.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
                    </ThemeSelect>
                    {selected && <p className="text-metadata-ui text-muted-foreground">{selected.description}</p>}
                </div>
                <div className="space-y-2">
                    <Label htmlFor="agent-llm-effort" className={labelClass}>Nível de esforço</Label>
                    <ThemeSelect id="agent-llm-effort" value={effort} disabled={disabled} onChange={(event) => setEffort(event.target.value as ServiceAgentLlmEffort)}>
                        {SERVICE_AGENT_LLM_EFFORTS.map((level) => <option key={level} value={level}>{SERVICE_AGENT_LLM_EFFORT_LABELS[level]}</option>)}
                    </ThemeSelect>
                </div>
            </div>

            <div className="space-y-2">
                <Label htmlFor="agent-llm-key" className={labelClass}>Chave da API</Label>
                <div className="flex flex-col gap-2 sm:flex-row">
                    <div className="relative flex-1">
                        <KeyRound aria-hidden="true" className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                        <Input id="agent-llm-key" type="password" autoComplete="off" spellCheck={false} value={apiKey} disabled={blocked}
                            placeholder={keySaved ? `Chave salva, final ${view.keyHint}` : SERVICE_AGENT_LLM_KEY_PLACEHOLDERS[provider]}
                            onChange={(event) => setApiKey(event.target.value)} className="pl-9" />
                    </div>
                    {view.hasKey && (
                        <Button type="button" variant="outline" disabled={disabled || busy !== null} onClick={() => void remove()}>
                            {busy === 'remove' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />} Remover chave
                        </Button>
                    )}
                </div>
                <p className="text-metadata-ui text-muted-foreground">
                    A chave é da conta da organização no provedor, que cobra o uso direto dela. O CRM guarda a chave cifrada e nunca a mostra de novo.
                </p>
            </div>

            <div className="flex flex-col gap-3 rounded-[var(--radius-control)] border border-border bg-card p-3 sm:flex-row sm:items-center sm:justify-between">
                <p role="status" className="flex items-center gap-2 ds-type-body text-foreground">
                    {view.lastTest ? (view.lastTest.ok
                        ? <CheckCircle2 aria-hidden="true" className="h-4 w-4 shrink-0 text-success-readable" />
                        : <XCircle aria-hidden="true" className="h-4 w-4 shrink-0 text-destructive-readable" />) : <PlugZap aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground" />}
                    {view.lastTest
                        ? `${view.lastTest.message} (${new Date(view.lastTest.at).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })})`
                        : view.hasKey ? 'Chave salva, ainda não testada.' : 'Nenhuma chave salva.'}
                </p>
                <div className="flex flex-wrap gap-2">
                    <Button type="button" variant="outline" disabled={disabled || !view.hasKey || switching || busy !== null} onClick={() => void test()}>
                        {busy === 'test' ? <Loader2 className="h-4 w-4 animate-spin" /> : <PlugZap className="h-4 w-4" />} Testar conexão
                    </Button>
                    <Button type="button" disabled={disabled || busy !== null || (Boolean(apiKey) && !view.encryptionReady) || (switching && view.hasKey && !apiKey)} onClick={() => void save()}>
                        {busy === 'save' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Salvar conexão
                    </Button>
                </div>
            </div>
        </div>
    );
}
