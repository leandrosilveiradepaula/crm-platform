'use client';

import { useEffect, useState } from 'react';
import { Loader2, Plus, Save, Trash2, Wallet } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { ThemeSelect } from '@/components/ui/theme/ThemeComponents';
import { getPaymentSettings, savePaymentSettings } from '@/app/(dashboard)/settings/scheduling-actions';
import {
    CANCELLATION_FREE_HOURS, FIRST_VISIT_PAYMENT_LABELS, FIRST_VISIT_PAYMENT_MODES, PAYMENT_HOLD_HOURS, PAYMENT_LIMITS,
    cancellationRuleText, isPixRecipientReady, type PaymentSettings as Settings, type PixRecipientProfile,
} from '@/config/payment';

const labelClass = 'text-muted-foreground text-metadata-ui font-semibold tracking-normal';

/**
 * Configurações → Agenda → Pagamento: the options of the "Forma de
 * pagamento" field, how the first appointment is paid and the cancellation
 * rule. No payment gateway: the clinic writes its own instructions (Pix key,
 * link) and the team marks what was paid.
 */
export function PaymentSettings({ canManage, initial = null }: { canManage: boolean; initial?: Settings | null }) {
    const [settings, setSettings] = useState<Settings | null>(initial);
    const [failed, setFailed] = useState(false);
    const [saving, setSaving] = useState(false);
    const [newMethod, setNewMethod] = useState('');

    useEffect(() => {
        if (!canManage || initial) return;
        let alive = true;
        getPaymentSettings()
            .then((value) => { if (alive) setSettings(value); })
            .catch(() => { if (alive) setFailed(true); });
        return () => { alive = false; };
    }, [canManage, initial]);

    if (!canManage) return null;
    if (!settings) {
        return (
            <p role="status" className="rounded-[var(--radius-control)] border border-border bg-surface-subtle p-3 text-metadata-ui text-muted-foreground">
                {failed ? 'Não foi possível carregar o pagamento.' : 'Carregando o pagamento...'}
            </p>
        );
    }

    const setFirst = (patch: Partial<Settings['firstVisit']>) => setSettings({ ...settings, firstVisit: { ...settings.firstVisit, ...patch } });
    const setCancellation = (patch: Partial<Settings['cancellation']>) => setSettings({ ...settings, cancellation: { ...settings.cancellation, ...patch } });
    const setMonthlyBilling = (patch: Partial<Settings['monthlyBilling']>) => setSettings({ ...settings, monthlyBilling: { ...settings.monthlyBilling, ...patch } });
    const setRecipientProfile = (id: string, patch: Partial<PixRecipientProfile>) => setMonthlyBilling({
        pixRecipientProfiles: settings.monthlyBilling.pixRecipientProfiles.map((profile) => profile.id === id ? { ...profile, ...patch } : profile),
    });
    const addRecipientProfile = () => {
        if (settings.monthlyBilling.pixRecipientProfiles.length >= PAYMENT_LIMITS.pixProfiles) return;
        setMonthlyBilling({ pixRecipientProfiles: [...settings.monthlyBilling.pixRecipientProfiles, {
            id: crypto.randomUUID(), institution: '', nickname: '', key: '', name: '', city: '', active: true,
        }] });
    };
    const addMethod = () => {
        const value = newMethod.replace(/\s+/g, ' ').trim();
        if (!value) return;
        if (settings.methods.some((item) => item.toLowerCase() === value.toLowerCase())) { toast.info('Esta forma já está na lista.'); return; }
        setSettings({ ...settings, methods: [...settings.methods, value.slice(0, PAYMENT_LIMITS.method)] });
        setNewMethod('');
    };
    const needsInstructions = settings.firstVisit.mode === 'advance' && !settings.firstVisit.instructions.trim();
    const rule = cancellationRuleText(settings);

    const save = async () => {
        if (needsInstructions) { toast.error('Escreva como pagar (chave Pix, link e valor) para cobrar a primeira consulta antecipadamente.'); return; }
        setSaving(true);
        const result = await savePaymentSettings(settings);
        setSaving(false);
        if (!result.success) { toast.error(result.error); return; }
        setSettings(result.value);
        toast.success('Pagamento salvo.');
    };

    return (
        <section aria-labelledby="payment-title" className="space-y-5 rounded-[var(--radius-panel)] border border-border bg-surface-raised p-4" data-qa-region="payment-settings">
            <div className="flex items-start gap-3">
                <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary"><Wallet className="h-4 w-4" /></span>
                <div className="min-w-0">
                    <h4 id="payment-title" className="ds-type-body font-semibold text-foreground">Pagamento</h4>
                    <p className="text-metadata-ui text-muted-foreground">
                        O sistema pode preparar o Pix no vencimento. O envio ao paciente e a conferência do crédito continuam com a equipe.
                    </p>
                </div>
            </div>

            <fieldset className="space-y-2">
                <legend className="ds-type-body font-medium text-foreground">Formas de pagamento do paciente</legend>
                <p className="text-metadata-ui text-muted-foreground">Opções do campo “Forma de pagamento” na ficha.</p>
                <ul className="space-y-2">
                    {settings.methods.map((method, index) => (
                        <li key={`${index}-${method}`} className="flex items-center gap-2">
                            <Label htmlFor={`payment-method-${index}`} className="sr-only">{`Forma de pagamento ${index + 1}`}</Label>
                            <Input id={`payment-method-${index}`} value={method} maxLength={PAYMENT_LIMITS.method}
                                onChange={(event) => setSettings({ ...settings, methods: settings.methods.map((item, i) => (i === index ? event.target.value : item)) })} />
                            <Button type="button" variant="ghost" size="icon" aria-label={`Remover ${method || 'forma de pagamento'}`}
                                onClick={() => setSettings({ ...settings, methods: settings.methods.filter((_, i) => i !== index) })}>
                                <Trash2 className="h-4 w-4" />
                            </Button>
                        </li>
                    ))}
                </ul>
                {settings.methods.length < PAYMENT_LIMITS.methods && (
                    <div className="flex items-center gap-2">
                        <Label htmlFor="payment-method-new" className="sr-only">Nova forma de pagamento</Label>
                        <Input id="payment-method-new" value={newMethod} maxLength={PAYMENT_LIMITS.method} placeholder="Ex.: Pacote de 4 sessões"
                            onChange={(event) => setNewMethod(event.target.value)}
                            onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); addMethod(); } }} />
                        <Button type="button" variant="outline" size="sm" onClick={addMethod} disabled={!newMethod.trim()}>
                            <Plus className="h-4 w-4" /> Adicionar
                        </Button>
                    </div>
                )}
            </fieldset>

            <fieldset className="space-y-3 border-t border-border pt-4">
                <div className="flex items-start justify-between gap-3">
                    <div>
                        <legend className="ds-type-body font-medium text-foreground">Contas recebedoras para Pix bancário</legend>
                        <p className="mt-1 text-metadata-ui text-muted-foreground">Cadastre destinos sem credenciais bancárias. Desativar um perfil preserva as solicitações antigas.</p>
                    </div>
                    <Button type="button" variant="outline" size="sm" onClick={addRecipientProfile}
                        disabled={settings.monthlyBilling.pixRecipientProfiles.length >= PAYMENT_LIMITS.pixProfiles}>
                        <Plus className="h-4 w-4" /> Adicionar conta
                    </Button>
                </div>
                {settings.monthlyBilling.pixRecipientProfiles.length === 0
                    ? <p className="text-metadata-ui text-muted-foreground">Nenhum perfil bancário cadastrado.</p>
                    : <ul className="space-y-3">
                        {settings.monthlyBilling.pixRecipientProfiles.map((profile, index) => <li key={profile.id} className="space-y-3 rounded-[var(--radius-control)] border border-border p-3">
                            <div className="flex items-center justify-between gap-3">
                                <h5 className="ds-type-body font-medium text-foreground">Conta recebedora {index + 1}</h5>
                                <div className="flex items-center gap-3">
                                    <Label htmlFor={`pix-profile-active-${profile.id}`} className="text-metadata-ui">{profile.active ? 'Ativo' : 'Inativo'}</Label>
                                    <Switch id={`pix-profile-active-${profile.id}`} checked={profile.active}
                                        onCheckedChange={(active) => setRecipientProfile(profile.id, { active })} />
                                </div>
                            </div>
                            <div className="grid gap-3 sm:grid-cols-2">
                                <div className="space-y-1">
                                    <Label htmlFor={`pix-profile-institution-${profile.id}`} className={labelClass}>Instituição</Label>
                                    <Input id={`pix-profile-institution-${profile.id}`} maxLength={PAYMENT_LIMITS.pixInstitution} value={profile.institution}
                                        onChange={(event) => setRecipientProfile(profile.id, { institution: event.target.value })} placeholder="Ex.: Bradesco" />
                                </div>
                                <div className="space-y-1">
                                    <Label htmlFor={`pix-profile-nickname-${profile.id}`} className={labelClass}>Apelido da conta</Label>
                                    <Input id={`pix-profile-nickname-${profile.id}`} maxLength={PAYMENT_LIMITS.pixNickname} value={profile.nickname}
                                        onChange={(event) => setRecipientProfile(profile.id, { nickname: event.target.value })} placeholder="Ex.: Recebimentos da clínica" />
                                </div>
                                <div className="space-y-1 sm:col-span-2">
                                    <Label htmlFor={`pix-profile-key-${profile.id}`} className={labelClass}>Chave Pix</Label>
                                    <Input id={`pix-profile-key-${profile.id}`} autoComplete="off" maxLength={PAYMENT_LIMITS.pixKey} value={profile.key}
                                        onChange={(event) => setRecipientProfile(profile.id, { key: event.target.value })} />
                                </div>
                                <div className="space-y-1">
                                    <Label htmlFor={`pix-profile-name-${profile.id}`} className={labelClass}>Favorecido</Label>
                                    <Input id={`pix-profile-name-${profile.id}`} autoComplete="organization" maxLength={PAYMENT_LIMITS.pixName} value={profile.name}
                                        onChange={(event) => setRecipientProfile(profile.id, { name: event.target.value })} />
                                </div>
                                <div className="space-y-1">
                                    <Label htmlFor={`pix-profile-city-${profile.id}`} className={labelClass}>Cidade</Label>
                                    <Input id={`pix-profile-city-${profile.id}`} autoComplete="address-level2" maxLength={PAYMENT_LIMITS.pixCity} value={profile.city}
                                        onChange={(event) => setRecipientProfile(profile.id, { city: event.target.value })} />
                                </div>
                            </div>
                        </li>)}
                    </ul>}
            </fieldset>

            <fieldset className="space-y-2 border-t border-border pt-4">
                <legend className="ds-type-body font-medium text-foreground">Início da cobrança mensal</legend>
                <p className="text-metadata-ui text-muted-foreground">
                    Defina o primeiro dia elegível depois da troca para a agenda do CRM. Antes dele, as consultas continuam sendo cobradas manualmente. Salvar essa data não gera cobranças, Pix nem mensagens; a automação ainda não está ativa.
                </p>
                <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
                    <div className="space-y-1">
                        <Label htmlFor="monthly-billing-starts-on" className={labelClass}>Primeiro dia elegível</Label>
                        <Input id="monthly-billing-starts-on" type="date" value={settings.monthlyBilling.startsOn ?? ''}
                            onChange={(event) => setMonthlyBilling({ startsOn: event.target.value || null })} />
                    </div>
                    <Button type="button" variant="outline" size="sm" disabled={!settings.monthlyBilling.startsOn}
                        onClick={() => setMonthlyBilling({ startsOn: null })}>
                        Limpar data
                    </Button>
                </div>
            </fieldset>

            <fieldset className="space-y-2 border-t border-border pt-4">
                <legend className="ds-type-body font-medium text-foreground">Dados para Pix mensal</legend>
                <p className="text-metadata-ui text-muted-foreground">
                    Informe a chave que recebe os valores da clínica, o nome do favorecido e a cidade. Esses dados serão usados para preparar um Pix copia e cola e QR Code; a equipe continua conferindo o crédito no banco antes de dar baixa.
                </p>
                <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1 sm:col-span-2">
                        <Label htmlFor="monthly-pix-key" className={labelClass}>Chave Pix da clínica</Label>
                        <Input id="monthly-pix-key" autoComplete="off" maxLength={PAYMENT_LIMITS.pixKey}
                            value={settings.monthlyBilling.pixRecipient.key}
                            onChange={(event) => setMonthlyBilling({ pixRecipient: { ...settings.monthlyBilling.pixRecipient, key: event.target.value } })}
                            placeholder="Chave cadastrada no banco" />
                    </div>
                    <div className="space-y-1">
                        <Label htmlFor="monthly-pix-name" className={labelClass}>Nome do favorecido</Label>
                        <Input id="monthly-pix-name" autoComplete="organization" maxLength={PAYMENT_LIMITS.pixName}
                            value={settings.monthlyBilling.pixRecipient.name}
                            onChange={(event) => setMonthlyBilling({ pixRecipient: { ...settings.monthlyBilling.pixRecipient, name: event.target.value } })}
                            placeholder="Nome que aparece no banco" />
                    </div>
                    <div className="space-y-1">
                        <Label htmlFor="monthly-pix-city" className={labelClass}>Cidade</Label>
                        <Input id="monthly-pix-city" autoComplete="address-level2" maxLength={PAYMENT_LIMITS.pixCity}
                            value={settings.monthlyBilling.pixRecipient.city}
                            onChange={(event) => setMonthlyBilling({ pixRecipient: { ...settings.monthlyBilling.pixRecipient, city: event.target.value } })}
                            placeholder="Cidade da conta" />
                    </div>
                </div>
            </fieldset>

            <fieldset className="space-y-2 border-t border-border pt-4">
                <legend className="sr-only">Emissão automática de Pix mensal</legend>
                <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0">
                        <Label htmlFor="monthly-billing-automatic-pix" className="ds-type-body font-medium text-foreground">Preparar Pix automaticamente no vencimento</Label>
                        <p id="monthly-billing-automatic-pix-help" className="text-metadata-ui text-muted-foreground">
                            A partir do vencimento de cada paciente, o sistema prepara um Pix com todas as consultas realizadas e ainda em aberto desde a data inicial. Não envia WhatsApp nem dá baixa; a equipe envia o código e confere o crédito no banco. Um Pix já aberto impede a emissão de outro.
                        </p>
                    </div>
                    <Switch id="monthly-billing-automatic-pix" aria-describedby="monthly-billing-automatic-pix-help"
                        checked={settings.monthlyBilling.automaticPixIssuanceEnabled}
                        disabled={!settings.monthlyBilling.automaticPixIssuanceEnabled && (!settings.monthlyBilling.startsOn || !isPixRecipientReady(settings.monthlyBilling.pixRecipient))}
                        onCheckedChange={(checked) => setMonthlyBilling({
                            automaticPixIssuanceEnabled: checked,
                            ...(!checked ? { automaticPixWhatsAppEnabled: false } : {}),
                        })} />
                </div>
                {!settings.monthlyBilling.startsOn && <p className="text-metadata-ui text-muted-foreground">Informe primeiro a data inicial para habilitar esta opção.</p>}
                {!isPixRecipientReady(settings.monthlyBilling.pixRecipient) && <p className="text-metadata-ui text-muted-foreground">Informe a chave Pix, o favorecido e a cidade para habilitar esta opção.</p>}
            </fieldset>

            <fieldset className="space-y-3 border-t border-border pt-4">
                <legend className="sr-only">Envio automático de cobrança mensal por WhatsApp</legend>
                <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0">
                        <Label htmlFor="monthly-billing-automatic-whatsapp" className="ds-type-body font-medium text-foreground">Enviar cobranças Pix e lembretes automaticamente pelo WhatsApp</Label>
                        <p id="monthly-billing-automatic-whatsapp-help" className="text-metadata-ui text-muted-foreground">
                            Envia cobranças recém-geradas e um lembrete D+1 para pacientes com autorização registrada na ficha e para o mesmo telefone autorizado. Desative para pausar novos envios e lembretes; nenhum desses envios confirma pagamento.
                        </p>
                    </div>
                    <Switch id="monthly-billing-automatic-whatsapp" aria-describedby="monthly-billing-automatic-whatsapp-help"
                        checked={settings.monthlyBilling.automaticPixWhatsAppEnabled}
                        disabled={!settings.monthlyBilling.automaticPixWhatsAppEnabled && !settings.monthlyBilling.automaticPixIssuanceEnabled}
                        onCheckedChange={(checked) => setMonthlyBilling({ automaticPixWhatsAppEnabled: checked })} />
                </div>
                {!settings.monthlyBilling.automaticPixIssuanceEnabled && <p className="text-metadata-ui text-muted-foreground">Ative primeiro a emissão automática de Pix; os dois controles permanecem desligados por padrão.</p>}
                <p className="text-metadata-ui text-muted-foreground">
                    Na API oficial da Meta, mensagens fora da janela de 24 horas exigem um modelo previamente aprovado. Sem modelo, cobranças fora da janela ficam para envio manual. O Evolution usa a conexão já configurada.
                </p>
                <div className="grid gap-3 sm:grid-cols-2">
                    <div className="space-y-1">
                    <Label htmlFor="monthly-pix-whatsapp-template" className={labelClass}>Modelo Meta para cobrança e lembrete (opcional)</Label>
                        <Input id="monthly-pix-whatsapp-template" autoComplete="off" maxLength={512}
                            value={settings.monthlyBilling.pixWhatsAppTemplateName ?? ''}
                            onChange={(event) => setMonthlyBilling({ pixWhatsAppTemplateName: event.target.value || null })}
                            placeholder="Ex.: cobranca_pix_mensal" />
                    </div>
                    <div className="space-y-1">
                        <Label htmlFor="monthly-pix-whatsapp-template-language" className={labelClass}>Idioma do modelo</Label>
                        <Input id="monthly-pix-whatsapp-template-language" autoComplete="off" maxLength={10}
                            value={settings.monthlyBilling.pixWhatsAppTemplateLanguage}
                            onChange={(event) => setMonthlyBilling({ pixWhatsAppTemplateLanguage: event.target.value })}
                            placeholder="pt_BR" />
                    </div>
                </div>
                <p className="text-metadata-ui text-muted-foreground">
                    O modelo deve estar aprovado no WhatsApp Manager e ter cinco campos no corpo, nesta ordem: nome do paciente, quantidade de consultas, valor, vencimento e código Pix copia e cola. É usado tanto na cobrança inicial quanto no lembrete D+1.
                </p>
                <div className="grid gap-3 border-t border-border pt-3 sm:grid-cols-2">
                    <div className="space-y-1">
                        <Label htmlFor="monthly-pix-receipt-template" className={labelClass}>Modelo Meta aprovado para recibo (opcional)</Label>
                        <Input id="monthly-pix-receipt-template" autoComplete="off" maxLength={512}
                            value={settings.monthlyBilling.pixReceiptWhatsAppTemplateName ?? ''}
                            onChange={(event) => setMonthlyBilling({ pixReceiptWhatsAppTemplateName: event.target.value || null })}
                            placeholder="Ex.: recibo_pix_pago" />
                    </div>
                    <div className="space-y-1">
                        <Label htmlFor="monthly-pix-receipt-template-language" className={labelClass}>Idioma do modelo de recibo</Label>
                        <Input id="monthly-pix-receipt-template-language" autoComplete="off" maxLength={10}
                            value={settings.monthlyBilling.pixReceiptWhatsAppTemplateLanguage}
                            onChange={(event) => setMonthlyBilling({ pixReceiptWhatsAppTemplateLanguage: event.target.value })}
                            placeholder="pt_BR" />
                    </div>
                </div>
                <p className="text-metadata-ui text-muted-foreground">
                    O modelo de recibo deve estar aprovado no WhatsApp Manager e ter três campos no corpo, nesta ordem: nome do paciente, valor pago e data da baixa. Fora da janela de 24 horas, sem modelo configurado o recibo fica em revisão.
                </p>
            </fieldset>

            <fieldset className="space-y-2 border-t border-border pt-4">
                <legend className="ds-type-body font-medium text-foreground">Primeira consulta (triagem)</legend>
                <div role="radiogroup" aria-label="Como a primeira consulta é paga" className="grid gap-2 sm:grid-cols-3">
                    {FIRST_VISIT_PAYMENT_MODES.map((mode) => (
                        <label key={mode} className={`flex cursor-pointer items-start gap-3 rounded-[var(--radius-control)] border p-3 ${settings.firstVisit.mode === mode ? 'border-primary bg-primary/5' : 'border-border'}`}>
                            <input type="radio" name="payment-first-visit" value={mode} checked={settings.firstVisit.mode === mode} onChange={() => setFirst({ mode })} className="mt-1 h-4 w-4 accent-[var(--color-primary)]" />
                            <span className="min-w-0">
                                <span className="block ds-type-body font-medium text-foreground">{FIRST_VISIT_PAYMENT_LABELS[mode].name}</span>
                                <span className="block text-metadata-ui text-muted-foreground">{FIRST_VISIT_PAYMENT_LABELS[mode].hint}</span>
                            </span>
                        </label>
                    ))}
                </div>
                {settings.firstVisit.mode === 'advance' && (
                    <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_12rem]">
                        <div className="space-y-1">
                            <Label htmlFor="payment-instructions" className={labelClass}>Como pagar (enviado pelo assistente)</Label>
                            <Textarea id="payment-instructions" rows={3} value={settings.firstVisit.instructions} maxLength={PAYMENT_LIMITS.instructions}
                                placeholder="Ex.: Pix (chave CNPJ) 00.000.000/0001-00, valor R$ 150,00. Envie o comprovante aqui."
                                aria-invalid={needsInstructions || undefined} aria-describedby="payment-instructions-help"
                                onChange={(event) => setFirst({ instructions: event.target.value })} />
                            <p id="payment-instructions-help" className={`text-metadata-ui ${needsInstructions ? 'text-destructive' : 'text-muted-foreground'}`}>
                                {needsInstructions ? 'Obrigatório para cobrar antecipadamente.' : 'Chave Pix ou link de pagamento e o valor. Só a primeira consulta de cada pessoa é cobrada assim.'}
                            </p>
                        </div>
                        <div className="space-y-1">
                            <Label htmlFor="payment-hold" className={labelClass}>Prazo para pagar</Label>
                            <ThemeSelect id="payment-hold" value={String(settings.firstVisit.holdHours)} onChange={(event) => setFirst({ holdHours: Number(event.target.value) })} className="h-10 w-full">
                                {PAYMENT_HOLD_HOURS.map((hours) => <option key={hours} value={hours}>{`${hours} horas`}</option>)}
                            </ThemeSelect>
                            <p className="text-metadata-ui text-muted-foreground">Sem pagamento no prazo, o horário é liberado e vira tarefa para a equipe. Nunca passa de 2 horas antes da consulta.</p>
                        </div>
                    </div>
                )}
            </fieldset>

            <fieldset className="space-y-3 border-t border-border pt-4">
                <legend className="sr-only">Cancelamento</legend>
                <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0">
                        <Label htmlFor="payment-cancel-on" className="ds-type-body font-medium text-foreground">Cobrar cancelamento em cima da hora</Label>
                        <p id="payment-cancel-help" className="text-metadata-ui text-muted-foreground">
                            Ao cancelar, a equipe vê se a consulta é cobrada, e o assistente informa a regra a quem pede para cancelar ou remarcar.
                        </p>
                    </div>
                    <Switch id="payment-cancel-on" aria-describedby="payment-cancel-help" checked={settings.cancellation.enabled} onCheckedChange={(checked) => setCancellation({ enabled: checked })} />
                </div>
                {settings.cancellation.enabled && (
                    <div className="grid gap-2 sm:grid-cols-[12rem_minmax(0,1fr)] sm:items-end">
                        <div className="space-y-1">
                            <Label htmlFor="payment-free-hours" className={labelClass}>Grátis com antecedência de</Label>
                            <ThemeSelect id="payment-free-hours" value={String(settings.cancellation.freeHours)} onChange={(event) => setCancellation({ freeHours: Number(event.target.value) })} className="h-10 w-full">
                                {CANCELLATION_FREE_HOURS.map((hours) => <option key={hours} value={hours}>{`${hours} horas`}</option>)}
                            </ThemeSelect>
                        </div>
                        {rule && <p className="text-metadata-ui text-muted-foreground">{rule}</p>}
                    </div>
                )}
            </fieldset>

            <div className="flex justify-end">
                <Button type="button" onClick={save} disabled={saving}>
                    {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Salvar pagamento
                </Button>
            </div>
        </section>
    );
}
