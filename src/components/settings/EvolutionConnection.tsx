'use client';

import { useEffect, useState } from 'react';
import { CheckCircle2, Loader2, PlugZap, QrCode, RefreshCw, Smartphone, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { checkEvolution, connectEvolution, getEvolutionConnection, removeEvolution } from '@/app/(dashboard)/settings/evolution-actions';
import { EVOLUTION_DEFAULT_INSTANCE, type EvolutionView } from '@/config/evolution';

const labelClass = 'text-muted-foreground text-metadata-ui font-semibold tracking-normal';
const when = (iso: string) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });

/**
 * Settings → Canais → WhatsApp pela Evolution API: the clinic's number read
 * by QR Code on its own Evolution server, while Meta has not approved the
 * official connection. While it is on, the CRM sends and receives through it.
 */
export function EvolutionConnection() {
    const [view, setView] = useState<EvolutionView | null>(null);
    const [serverUrl, setServerUrl] = useState('');
    const [apiKey, setApiKey] = useState('');
    const [testNumbers, setTestNumbers] = useState('');
    const [qr, setQr] = useState<string | null>(null);
    const [busy, setBusy] = useState<'connect' | 'check' | 'remove' | null>(null);

    useEffect(() => {
        getEvolutionConnection().then((value) => { setView(value); setServerUrl(value.serverUrl || ''); setTestNumbers(value.testNumbers.join('\n')); }).catch(() => setView(null));
    }, []);

    const connected = Boolean(view?.lastTest?.ok && view.serverUrl);
    const saved = Boolean(view?.serverUrl && view.hasApiKey);

    const run = async <T,>(kind: NonNullable<typeof busy>, action: () => Promise<T>, done: (value: T) => void) => {
        setBusy(kind);
        try { done(await action()); }
        catch { toast.error('Você não tem permissão para alterar os canais, ou o servidor não respondeu.'); }
        finally { setBusy(null); }
    };
    const connect = () => run('connect', () => connectEvolution({
        serverUrl, apiKey: apiKey || undefined, instance: view?.instance || EVOLUTION_DEFAULT_INSTANCE, appOrigin: window.location.origin, testNumbers,
    }), (result) => {
        if (!result.success) { toast.error(result.error); return; }
        setView(result.value.view); setApiKey(''); setQr(result.value.qr);
        setTestNumbers(result.value.view.testNumbers.join('\n'));
        toast.success(result.value.qr ? 'Leia o QR Code com o WhatsApp do celular.' : 'Salvo.');
    });
    const check = () => run('check', checkEvolution, (result) => {
        if (!result.success) { toast.error(result.error); return; }
        setView(result.value);
        if (result.value.lastTest?.ok) { setQr(null); toast.success('Celular conectado.'); }
        else toast.error(result.value.lastTest?.message || 'Ainda não conectado.');
    });
    const remove = () => run('remove', removeEvolution, (result) => {
        if (!result.success) { toast.error(result.error); return; }
        setView(result.value); setQr(null); setServerUrl('');
        toast.success('Evolution desligada. O CRM volta a usar o WhatsApp oficial, se estiver conectado.');
    });

    const status = connected
        ? <span className="inline-flex items-center gap-1.5 self-start rounded-full bg-success-subtle px-2.5 py-1 text-metadata-ui font-semibold text-success-readable"><CheckCircle2 aria-hidden="true" className="h-3.5 w-3.5" /> Conectado</span>
        : <span className="inline-flex items-center gap-1.5 self-start rounded-full bg-muted px-2.5 py-1 text-metadata-ui font-semibold text-muted-foreground"><PlugZap aria-hidden="true" className="h-3.5 w-3.5" /> Não conectado</span>;

    return (
        <section aria-labelledby="evolution-title" data-qa-channel="evolution" className="space-y-4 rounded-[var(--radius-panel)] border border-border bg-surface-raised p-4">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div className="flex items-start gap-3">
                    <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary"><Smartphone className="h-4 w-4" /></span>
                    <div className="min-w-0">
                        <h4 id="evolution-title" className="ds-type-body font-semibold text-foreground">WhatsApp por QR Code (Evolution API)</h4>
                        <p className="text-metadata-ui text-muted-foreground">
                            Para usar enquanto a Meta não aprova o WhatsApp oficial. Ligado, o CRM envia e recebe por aqui. Não é oficial: evite mandar mensagens para quem não escreveu antes.
                        </p>
                    </div>
                </div>
                {status}
            </div>
            {view && !view.encryptionReady && (
                <p role="status" className="rounded-[var(--radius-control)] border border-warning bg-warning-subtle p-3 text-metadata-ui text-foreground">
                    O servidor ainda não tem a chave de criptografia (variável CRM_SECRETS_KEY). Sem ela, o CRM não guarda a chave da Evolution.
                </p>
            )}
            <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
                <div className="space-y-2">
                    <Label htmlFor="evolution-url" className={labelClass}>Endereço da Evolution</Label>
                    <Input id="evolution-url" value={serverUrl} maxLength={200} autoComplete="off" placeholder="https://evo-1-2-3-4.sslip.io"
                        onChange={(event) => setServerUrl(event.target.value.trim())} />
                </div>
                <div className="space-y-2">
                    <Label htmlFor="evolution-key" className={labelClass}>Chave da API</Label>
                    <Input id="evolution-key" type="password" value={apiKey} maxLength={200} autoComplete="off"
                        placeholder={view?.hasApiKey ? 'Chave salva' : 'A chave que o instalador mostrou'}
                        onChange={(event) => setApiKey(event.target.value.trim())} />
                </div>
            </div>
            <div className="space-y-2">
                <Label htmlFor="evolution-test-numbers" className={labelClass}>Modo de teste: só estes números (opcional)</Label>
                <Textarea id="evolution-test-numbers" value={testNumbers} rows={3} maxLength={400}
                    placeholder={'55 51 99999-9999\n55 51 98888-8888'}
                    onChange={(event) => setTestNumbers(event.target.value)} />
                <p className="text-metadata-ui text-muted-foreground">
                    Use quando conectar um WhatsApp pessoal. Preenchido, o CRM só recebe e só envia para estes números: as outras conversas do celular ficam fora do CRM e a IA não responde ninguém além deles. Deixe vazio quando for o número da clínica.
                </p>
            </div>
            {qr && (
                <figure className="flex flex-col items-center gap-2 rounded-[var(--radius-control)] border border-border bg-card p-4">
                    {/* eslint-disable-next-line @next/next/no-img-element -- a data URL from the clinic's own server */}
                    <img src={qr} alt="QR Code para conectar o WhatsApp" className="size-64" />
                    <figcaption className="text-center text-metadata-ui text-muted-foreground">
                        No celular: WhatsApp → Aparelhos conectados → Conectar aparelho. Depois clique em Conferir.
                    </figcaption>
                </figure>
            )}
            <div className="flex flex-col gap-3 rounded-[var(--radius-control)] border border-border bg-card p-3 lg:flex-row lg:items-center lg:justify-between">
                <div role="status" className="space-y-1">
                    <p className="ds-type-body text-foreground">
                        {view?.lastTest ? `${view.lastTest.message}${view.displayName ? ` ${view.displayName}.` : ''} (${when(view.lastTest.at)})` : 'Ainda não conectado.'}
                    </p>
                    <p className="text-metadata-ui text-muted-foreground">
                        {view?.lastEventAt ? `Última mensagem recebida em ${when(view.lastEventAt)}.` : 'Nenhuma mensagem recebida ainda.'}
                    </p>
                </div>
                <div className="flex flex-wrap gap-2">
                    {saved && (
                        <Button type="button" variant="outline" disabled={busy !== null} onClick={() => void remove()}>
                            {busy === 'remove' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />} Desligar
                        </Button>
                    )}
                    {saved && (
                        <Button type="button" variant="outline" disabled={busy !== null} onClick={() => void check()}>
                            {busy === 'check' ? <Loader2 className="h-4 w-4 animate-spin" /> : <RefreshCw className="h-4 w-4" />} Conferir
                        </Button>
                    )}
                    <Button type="button" disabled={busy !== null || !serverUrl || (!apiKey && !view?.hasApiKey) || (view !== null && !view.encryptionReady)} onClick={() => void connect()}>
                        {busy === 'connect' ? <Loader2 className="h-4 w-4 animate-spin" /> : <QrCode className="h-4 w-4" />} {connected ? 'Salvar' : 'Conectar'}
                    </Button>
                </div>
            </div>
        </section>
    );
}
