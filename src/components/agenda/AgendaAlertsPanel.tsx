'use client';

import { useCallback, useEffect, useState } from 'react';
import { toast } from 'sonner';
import { Bell, BellOff, BellRing, Download, Loader2, Share, Smartphone, Trash2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { ThemeSelect } from '@/components/ui/theme/ThemeComponents';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import {
    getMyAlerts, removeMyDevice, saveMyAlertPreferences, sendMyTestAlert, subscribeThisDevice, type MyAlertsView,
} from '@/app/(dashboard)/minha-agenda/alert-actions';
import { AGENDA_ALERT_KIND_HINTS, AGENDA_ALERT_KIND_LABELS, AGENDA_ALERT_REMINDER_MINUTES, REMINDER_LABEL, type AgendaAlertPreferences } from '@/config/agenda-alerts';

type Platform = { ios: boolean; android: boolean; installed: boolean; pushSupported: boolean };
type InstallPrompt = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: string }> };

function detectPlatform(): Platform {
    const agent = navigator.userAgent;
    const ios = /iPhone|iPad|iPod/.test(agent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const installed = window.matchMedia('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
    const pushSupported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window && window.isSecureContext;
    return { ios, android: /Android/.test(agent), installed, pushSupported };
}

function keyBytes(base64: string): Uint8Array<ArrayBuffer> {
    const padded = (base64 + '='.repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
    const raw = atob(padded);
    const bytes = new Uint8Array(new ArrayBuffer(raw.length));
    for (let index = 0; index < raw.length; index += 1) bytes[index] = raw.charCodeAt(index);
    return bytes;
}

const BOOL_KINDS = ['newBooking', 'cancellation', 'moved', 'dailySummary'] as const;

/**
 * "Alertas no celular" on Minha agenda: install the CRM on the phone's home
 * screen, turn the alerts on for this phone and choose which ones come.
 */
export function AgendaAlertsPanel({ scope = 'agenda' }: { scope?: 'agenda' | 'center' }) {
    const center = scope === 'center';
    const [open, setOpen] = useState(false);
    const [view, setView] = useState<MyAlertsView | null>(null);
    const [platform, setPlatform] = useState<Platform | null>(null);
    const [endpoint, setEndpoint] = useState<string | null>(null);
    const [permission, setPermission] = useState<NotificationPermission | 'unsupported'>('default');
    const [busy, setBusy] = useState<string | null>(null);
    const [installPrompt, setInstallPrompt] = useState<InstallPrompt | null>(null);

    const refreshDevice = useCallback(async () => {
        const detected = detectPlatform();
        const registration = detected.pushSupported ? await navigator.serviceWorker.getRegistration('/').catch(() => undefined) : undefined;
        const subscription = await registration?.pushManager.getSubscription().catch(() => null);
        setPlatform(detected);
        setPermission(detected.pushSupported ? Notification.permission : 'unsupported');
        setEndpoint(subscription?.endpoint ?? null);
    }, []);

    useEffect(() => {
        const keep = (event: Event) => { event.preventDefault(); setInstallPrompt(event as InstallPrompt); };
        window.addEventListener('beforeinstallprompt', keep);
        void Promise.resolve().then(refreshDevice);
        getMyAlerts().then(setView).catch(() => setView(null));
        return () => window.removeEventListener('beforeinstallprompt', keep);
    }, [refreshDevice]);

    if (view && !view.enabled) return null;
    const thisDeviceOn = Boolean(endpoint && permission === 'granted');

    const turnOn = async () => {
        if (!view?.publicKey) { toast.error('Os alertas ainda não estão prontos no servidor. Avise o administrador.'); return; }
        setBusy('on');
        try {
            const result = await Notification.requestPermission();
            setPermission(result);
            if (result !== 'granted') { toast.error('O celular não deixou mostrar alertas. Veja abaixo como liberar.'); return; }
            const registration = await navigator.serviceWorker.register('/sw.js', { scope: '/' });
            await navigator.serviceWorker.ready;
            const existing = await registration.pushManager.getSubscription();
            const subscription = existing ?? await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(view.publicKey) });
            const saved = await subscribeThisDevice(subscription.toJSON());
            if (!saved.success) { toast.error(saved.error); return; }
            setEndpoint(subscription.endpoint);
            setView({ ...view, devices: saved.value ?? view.devices });
            toast.success('Alertas ligados. Um alerta de teste foi enviado.');
        } catch {
            toast.error('Não foi possível ligar os alertas neste aparelho.');
        } finally {
            setBusy(null);
        }
    };

    const turnOff = async () => {
        setBusy('off');
        try {
            const registration = await navigator.serviceWorker.getRegistration('/');
            const subscription = await registration?.pushManager.getSubscription();
            const target = subscription?.endpoint ?? endpoint;
            await subscription?.unsubscribe().catch(() => false);
            const result = target ? await removeMyDevice({ endpoint: target }) : null;
            setEndpoint(null);
            if (result?.success && view) setView({ ...view, devices: result.value ?? [] });
            toast.success('Alertas desligados neste aparelho.');
        } finally {
            setBusy(null);
        }
    };

    const removeDevice = async (id: string) => {
        setBusy(`remove:${id}`);
        const result = await removeMyDevice({ id }).catch(() => null);
        setBusy(null);
        if (result?.success && view) setView({ ...view, devices: result.value ?? [] });
        void Promise.resolve().then(refreshDevice);
    };

    const setPreference = async (patch: Partial<AgendaAlertPreferences>) => {
        if (!view) return;
        const next = { ...view.preferences, ...patch };
        setView({ ...view, preferences: next });
        const result = await saveMyAlertPreferences(next).catch(() => ({ success: false as const, error: 'Não foi possível salvar.' }));
        if (!result.success) toast.error(result.error);
    };

    const test = async () => {
        setBusy('test');
        const result = await sendMyTestAlert().catch(() => ({ success: false as const, error: 'Não foi possível enviar.' }));
        setBusy(null);
        if (result.success) toast.success('Alerta de teste enviado.'); else toast.error(result.error);
    };

    const install = async () => {
        if (!installPrompt) return;
        await installPrompt.prompt();
        await installPrompt.userChoice.catch(() => null);
        setInstallPrompt(null);
    };

    const iosNeedsInstall = Boolean(platform?.ios && !platform.installed);

    return (
        <>
            <Button type="button" variant={thisDeviceOn ? 'outline' : 'default'} size="sm" className="h-11" onClick={() => setOpen(true)} data-qa={center ? 'center-alerts-open' : 'agenda-alerts-open'}>
                {thisDeviceOn ? <BellRing aria-hidden="true" className="h-4 w-4" /> : <Bell aria-hidden="true" className="h-4 w-4" />}
                {thisDeviceOn ? 'Alertas ligados' : 'Alertas no celular'}
            </Button>
            <Sheet open={open} onOpenChange={setOpen}>
                <SheetContent side="right" className="w-full gap-0 overflow-y-auto p-0 sm:max-w-md" data-qa-region="agenda-alerts">
                    <SheetHeader className="border-b border-border p-4">
                        <SheetTitle>Alertas no celular</SheetTitle>
                        <SheetDescription>{center
                            ? 'Receba no celular os alertas que são do seu perfil: conversas esperando, pagamentos, faltas, envios que falharam e risco.'
                            : 'Receba no celular quando a sua agenda muda e antes de cada sessão.'}</SheetDescription>
                    </SheetHeader>
                    <div className="space-y-6 p-4">
                        {!view ? (
                            <p role="status" className="flex items-center gap-2 text-metadata-ui text-muted-foreground"><Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" /> Carregando...</p>
                        ) : (
                            <>
                                {!center && !view.linked && (
                                    <p className="rounded-[var(--radius-control)] border border-warning/40 bg-warning-subtle p-3 text-metadata-ui text-warning-readable">
                                        Sua conta ainda não está ligada a um profissional da agenda. Peça a um administrador (Configurações, Equipe, Editar). Sem isso não chegam alertas.
                                    </p>
                                )}

                                <section aria-labelledby="alerts-step-install" className="space-y-2">
                                    <h3 id="alerts-step-install" className="flex items-center gap-2 ds-type-body font-semibold text-foreground">
                                        <Smartphone aria-hidden="true" className="h-4 w-4 text-primary" /> 1. Coloque o sistema na tela do celular
                                    </h3>
                                    {platform?.installed ? (
                                        <p className="text-metadata-ui text-muted-foreground">Pronto: você está usando o aplicativo instalado.</p>
                                    ) : platform?.ios ? (
                                        <ol className="list-decimal space-y-1 pl-5 ds-type-body text-foreground">
                                            <li>Abra este endereço no <strong>Safari</strong>.</li>
                                            <li>Toque em <Share aria-label="Compartilhar" className="inline h-4 w-4 align-text-bottom" /> <strong>Compartilhar</strong>.</li>
                                            <li>Escolha <strong>Adicionar à Tela de Início</strong>.</li>
                                            <li>Abra pelo ícone novo e volte aqui para ligar os alertas.</li>
                                        </ol>
                                    ) : installPrompt ? (
                                        <Button type="button" variant="outline" onClick={install}><Download aria-hidden="true" className="h-4 w-4" /> Instalar aplicativo</Button>
                                    ) : (
                                        <p className="ds-type-body text-foreground">
                                            No Android, abra o menu do Chrome <span aria-hidden="true">(⋮)</span> e toque em <strong>Instalar aplicativo</strong> ou <strong>Adicionar à tela inicial</strong>.
                                            No computador, funciona direto no navegador.
                                        </p>
                                    )}
                                </section>

                                <section aria-labelledby="alerts-step-on" className="space-y-2">
                                    <h3 id="alerts-step-on" className="flex items-center gap-2 ds-type-body font-semibold text-foreground">
                                        <Bell aria-hidden="true" className="h-4 w-4 text-primary" /> 2. Ligue os alertas neste aparelho
                                    </h3>
                                    {iosNeedsInstall ? (
                                        <p className="text-metadata-ui text-muted-foreground">No iPhone, os alertas só funcionam pelo ícone na tela de início (passo 1).</p>
                                    ) : permission === 'unsupported' ? (
                                        <p className="text-metadata-ui text-muted-foreground">Este navegador não recebe alertas. Use o Chrome no Android ou o Safari no iPhone (iOS 16.4 ou mais novo).</p>
                                    ) : permission === 'denied' ? (
                                        <p className="rounded-[var(--radius-control)] border border-warning/40 bg-warning-subtle p-3 text-metadata-ui text-warning-readable">
                                            Os alertas foram bloqueados neste aparelho. Libere em Ajustes do celular, Notificações, e toque em Ligar de novo.
                                        </p>
                                    ) : null}
                                    {thisDeviceOn ? (
                                        <div className="flex flex-wrap gap-2">
                                            <Button type="button" variant="outline" onClick={test} disabled={busy !== null}>
                                                {busy === 'test' ? <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" /> : <BellRing aria-hidden="true" className="h-4 w-4" />} Enviar teste
                                            </Button>
                                            <Button type="button" variant="ghost" onClick={turnOff} disabled={busy !== null}>
                                                <BellOff aria-hidden="true" className="h-4 w-4" /> Desligar neste aparelho
                                            </Button>
                                        </div>
                                    ) : (
                                        <Button type="button" onClick={turnOn} disabled={busy !== null || iosNeedsInstall || permission === 'unsupported'} className="h-11 w-full sm:w-auto">
                                            {busy === 'on' ? <Loader2 aria-hidden="true" className="h-4 w-4 animate-spin" /> : <Bell aria-hidden="true" className="h-4 w-4" />} Ligar alertas neste aparelho
                                        </Button>
                                    )}
                                </section>

                                {!center && <fieldset className="space-y-3 border-t border-border pt-4">
                                    <legend className="ds-type-body font-semibold text-foreground">O que avisar</legend>
                                    {BOOL_KINDS.filter((kind) => view.offered[kind]).map((kind) => (
                                        <div key={kind} className="flex items-start justify-between gap-4">
                                            <div className="min-w-0">
                                                <Label htmlFor={`alert-${kind}`} className="ds-type-body font-medium text-foreground">{AGENDA_ALERT_KIND_LABELS[kind]}</Label>
                                                <p id={`alert-${kind}-hint`} className="text-metadata-ui text-muted-foreground">{AGENDA_ALERT_KIND_HINTS[kind]}</p>
                                            </div>
                                            <Switch id={`alert-${kind}`} checked={view.preferences[kind]} aria-describedby={`alert-${kind}-hint`}
                                                onCheckedChange={(value) => setPreference({ [kind]: value })} />
                                        </div>
                                    ))}
                                    {view.offered.reminder && (
                                        <div className="space-y-1">
                                            <Label htmlFor="alert-reminder" className="ds-type-body font-medium text-foreground">{AGENDA_ALERT_KIND_LABELS.reminder}</Label>
                                            <ThemeSelect id="alert-reminder" value={String(view.preferences.reminderMinutes)} className="h-11 w-full"
                                                onChange={(event) => setPreference({ reminderMinutes: Number(event.target.value) })}>
                                                {AGENDA_ALERT_REMINDER_MINUTES.map((minutes) => <option key={minutes} value={minutes}>{REMINDER_LABEL(minutes)}</option>)}
                                            </ThemeSelect>
                                        </div>
                                    )}
                                </fieldset>}

                                {view.devices.length > 0 && (
                                    <section aria-labelledby="alerts-devices" className="space-y-2 border-t border-border pt-4">
                                        <h3 id="alerts-devices" className="ds-type-body font-semibold text-foreground">Aparelhos que recebem</h3>
                                        <ul className="space-y-1">
                                            {view.devices.map((device) => (
                                                <li key={device.id} className="flex items-center justify-between gap-2 rounded-[var(--radius-control)] border border-border px-3 py-2">
                                                    <span className="min-w-0 ds-type-body text-foreground">{device.label}</span>
                                                    <Button type="button" variant="ghost" size="icon" aria-label={`Remover ${device.label}`} onClick={() => removeDevice(device.id)} disabled={busy !== null}>
                                                        <Trash2 aria-hidden="true" className="h-4 w-4" />
                                                    </Button>
                                                </li>
                                            ))}
                                        </ul>
                                    </section>
                                )}
                            </>
                        )}
                    </div>
                </SheetContent>
            </Sheet>
        </>
    );
}
