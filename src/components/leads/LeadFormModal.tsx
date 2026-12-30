'use client';

import { useState, useEffect, useId } from 'react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { User, Mail, Phone, Building, Loader2, AlertTriangle } from 'lucide-react';
import { Lead } from '@/types/lead';
import { ThemeInput, ThemeLabel, ThemeSelect } from '@/components/ui/theme/ThemeComponents';
import { useDialogBackgroundInert } from '@/components/ui/useDialogBackgroundInert';
import { isValidCpf } from '@/lib/cpf';
import { createLead, findLeadsWithPhone, updateLead } from '@/app/(dashboard)/leads/actions';
import { useVocabulary } from '@/components/providers/VocabularyProvider';
import type { LeadContactModel } from '@/config/lead-funnel';

/** Suggestions only; the field is free text stored in `leads.source`. */
const LEAD_SOURCE_SUGGESTIONS = ['Instagram', 'Facebook', 'WhatsApp', 'Google', 'Site', 'Indicação'];

interface LeadFormModalProps {
    isOpen: boolean;
    onClose: () => void;
    lead?: Lead;
    /** `person`: individuals (name and phone required); `company`: B2B. */
    contactModel?: LeadContactModel;
    /** Column of a new lead created from the board. */
    defaultStatus?: string;
    /** Services of the organization (agenda and assistant); empty uses the product lines. */
    interestOptions?: string[];
}

export function LeadFormModal({ isOpen, onClose, lead, contactModel = 'company', defaultStatus, interestOptions: services = [] }: LeadFormModalProps) {
    const isPerson = contactModel === 'person';
    const vocabulary = useVocabulary();
    const [loading, setLoading] = useState(false);
    // Leads that already use the typed phone; the second submit saves anyway.
    const [phoneMatches, setPhoneMatches] = useState<Array<{ id: string; name: string }>>([]);
    const [confirmedPhone, setConfirmedPhone] = useState<string | null>(null);
    const [cpfInvalid, setCpfInvalid] = useState(false);
    const formId = useId();
    useDialogBackgroundInert(isOpen);

    const [formData, setFormData] = useState<Partial<Lead>>({
        company: '',
        contact_name: '',
        email: '',
        phone: '',
        interest: '',
        source: '',
        status: 'Novo'
    });

    // Interest options are the organization's services (agenda and
    // assistant) or, without them, its product lines. A value saved earlier
    // with a different wording stays selectable.
    // People (clinics) without services set up type the interest; product
    // lines are a company vocabulary and never fit there.
    const freeInterest = isPerson && services.length === 0;
    // The company field is for B2B leads; a person keeps it only if it was filled before.
    const showCompany = !isPerson || Boolean(lead?.company && lead.company !== lead.contact_name);
    const interestOptions = Array.from(new Set([
        ...(services.length ? services : [vocabulary.lineHardware, vocabulary.lineSoftware, vocabulary.lineService, vocabulary.lineSupport]),
        ...(formData.interest ? [formData.interest] : []),
    ]));

    useEffect(() => {
        if (lead) {
            setFormData({
                // For individuals the name is stored as company; show it empty.
                company: isPerson && lead.company === lead.contact_name ? '' : lead.company,
                contact_name: lead.contact_name,
                email: lead.email,
                phone: lead.phone,
                cnpj: lead.cnpj || '',
                interest: lead.interest || '',
                source: lead.source || '',
                utm_campaign: lead.utm_campaign || '',
                unit: lead.unit || '',
                status: lead.status
            });
        } else {
            setFormData({
                company: '',
                contact_name: '',
                email: '',
                phone: '',
                cnpj: '',
                interest: '',
                source: '',
                utm_campaign: '',
                unit: '',
                status: defaultStatus || 'Novo'
            });
        }
        setPhoneMatches([]);
        setConfirmedPhone(null);
        setCpfInvalid(false);
    }, [lead, isOpen, isPerson, defaultStatus]);

    /** True when the phone is new here and another lead already has it. */
    const phoneAlreadyUsed = async (): Promise<boolean> => {
        const phone = (formData.phone || '').trim();
        if (!phone || phone === confirmedPhone || (lead && phone === (lead.phone || '').trim())) return false;
        try {
            const matches = await findLeadsWithPhone(phone, lead?.id ?? null);
            if (!matches.length) return false;
            setPhoneMatches(matches);
            setConfirmedPhone(phone);
            return true;
        } catch {
            return false;
        }
    };


    const handleSubmit = async (e: React.FormEvent) => {
        e.preventDefault();
        // Checked here because a server error message does not reach the browser in production.
        if (isPerson && formData.cnpj?.trim() && !isValidCpf(formData.cnpj)) { setCpfInvalid(true); return; }
        setLoading(true);

        try {
            if (await phoneAlreadyUsed()) return;
            if (lead) {
                await updateLead(lead.id, formData);
            } else {
                await createLead(formData);
            }
            onClose();
        } catch (error) {
            console.error('Error saving lead:', error);
            alert(error instanceof Error && error.message.startsWith('Preencha') ? error.message : 'Erro ao salvar lead.');
        } finally {
            setLoading(false);
        }
    };

    return (
        <Dialog open={isOpen} onOpenChange={onClose}>
            <DialogContent className="sm:max-w-xl bg-card border-border text-foreground p-0 max-h-[var(--ds-form-dialog-max-height)] overflow-y-auto rounded-[var(--radius-panel)] shadow-card-ui">
                <DialogHeader className="bg-surface-subtle p-[var(--ds-form-dialog-gutter)] border-b border-border relative">
                    <DialogTitle className="text-page-title font-black tracking-tight text-foreground flex items-center gap-3">
                        <div className="p-2.5 bg-primary/20 rounded-[var(--radius-panel)]">
                            <User className="w-5 h-5 text-primary" />
                        </div>
                        {isPerson ? (lead ? 'Editar contato' : 'Novo contato') : (lead ? 'Editar Lead' : 'Novo Lead')}
                    </DialogTitle>
                    <DialogDescription className="ds-type-body text-muted-foreground mt-2 leading-relaxed">
                        {isPerson ? 'Dados de quem entrou em contato. Só nome e telefone são obrigatórios.' : 'Gerencie as informações do seu potencial cliente'}
                    </DialogDescription>
                </DialogHeader>

                <form onSubmit={handleSubmit} className="p-[var(--ds-form-dialog-gutter)] grid grid-cols-2 gap-4">
                    <div className="col-span-2 space-y-1">
                        <ThemeLabel htmlFor={`${formId}-contact`}>{isPerson ? 'Nome *' : 'Nome do Contato *'}</ThemeLabel>
                        <div className="relative">
                            <User className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground z-10" />
                            <ThemeInput id={`${formId}-contact`}
                                required
                                value={formData.contact_name}
                                onChange={e => setFormData({ ...formData, contact_name: e.target.value })}
                                className="pl-10"
                                placeholder="Nome completo"
                            />
                        </div>
                    </div>

                    {showCompany && <div className="col-span-2 space-y-1">
                        <ThemeLabel htmlFor={`${formId}-company`}>{isPerson ? 'Empresa (opcional)' : 'Empresa *'}</ThemeLabel>
                        <div className="relative">
                            <Building className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground z-10" />
                            <ThemeInput id={`${formId}-company`}
                                required={!isPerson}
                                value={formData.company}
                                onChange={e => setFormData({ ...formData, company: e.target.value })}
                                className="pl-10"
                                placeholder={isPerson ? 'Só se a pessoa representar uma empresa' : 'Nome da empresa'}
                            />
                        </div>
                    </div>}

                    <div className="col-span-2 md:col-span-1 space-y-1">
                        <ThemeLabel htmlFor={`${formId}-email`}>{isPerson ? 'E-mail' : 'Email *'}</ThemeLabel>
                        <div className="relative">
                            <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground z-10" />
                            <ThemeInput id={`${formId}-email`}
                                required={!isPerson}
                                type="email"
                                value={formData.email}
                                onChange={e => setFormData({ ...formData, email: e.target.value })}
                                className="pl-10"
                                placeholder={isPerson ? 'email@exemplo.com' : 'email@empresa.com'}
                            />
                        </div>
                    </div>

                    <div className="col-span-2 md:col-span-1 space-y-1">
                        <ThemeLabel htmlFor={`${formId}-phone`}>{isPerson ? 'Telefone / WhatsApp *' : 'Telefone'}</ThemeLabel>
                        <div className="relative">
                            <Phone className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground z-10" />
                            <ThemeInput id={`${formId}-phone`}
                                required={isPerson}
                                type="tel"
                                value={formData.phone}
                                onChange={e => { setFormData({ ...formData, phone: e.target.value }); setPhoneMatches([]); }}
                                className="pl-10"
                                placeholder="(00) 00000-0000"
                                aria-describedby={phoneMatches.length ? `${formId}-phone-matches` : undefined}
                            />
                        </div>
                    </div>

                    {isPerson && (
                        <div className="col-span-2 md:col-span-1 space-y-1">
                            <ThemeLabel htmlFor={`${formId}-cpf`}>CPF (opcional)</ThemeLabel>
                            <ThemeInput id={`${formId}-cpf`} inputMode="numeric" maxLength={14} value={formData.cnpj || ''}
                                onChange={e => { setFormData({ ...formData, cnpj: e.target.value }); setCpfInvalid(false); }} placeholder="000.000.000-00"
                                aria-invalid={cpfInvalid} aria-describedby={cpfInvalid ? `${formId}-cpf-error` : undefined} />
                            {cpfInvalid && <p id={`${formId}-cpf-error`} role="alert" className="ds-type-label text-destructive-readable">CPF inválido: confira os números ou deixe em branco.</p>}
                        </div>
                    )}

                    {phoneMatches.length > 0 && (
                        <div id={`${formId}-phone-matches`} role="status" className="col-span-2 flex items-start gap-2 rounded-[var(--radius-control)] border border-warning bg-warning-subtle p-3 ds-type-body text-foreground">
                            <AlertTriangle aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
                            <div className="space-y-1">
                                <p>Já existe {isPerson ? (phoneMatches.length === 1 ? 'uma pessoa' : 'pessoas') : (phoneMatches.length === 1 ? 'um lead' : 'leads')} com este telefone:{' '}
                                    {phoneMatches.map((match, index) => (
                                        <span key={match.id}>{index > 0 && ', '}<a href={`/leads?lead=${match.id}`} className="font-medium underline underline-offset-4">{match.name}</a></span>
                                    ))}.
                                </p>
                                <p className="text-muted-foreground">Se for outra pessoa com o mesmo número (por exemplo, um responsável), salve de novo para continuar.</p>
                            </div>
                        </div>
                    )}

                    <div className="col-span-2 space-y-1">
                        <ThemeLabel htmlFor={`${formId}-interest`}>{services.length || isPerson ? 'Interesse (serviço)' : 'Interesse Principal'}</ThemeLabel>
                        {freeInterest ? (<>
                            <ThemeInput id={`${formId}-interest`}
                                value={formData.interest || ''}
                                onChange={e => setFormData({ ...formData, interest: e.target.value })}
                                placeholder="Ex.: Psicoterapia individual"
                                maxLength={120}
                                aria-describedby={`${formId}-interest-hint`}
                            />
                            <p id={`${formId}-interest-hint`} className="ds-type-label text-muted-foreground">Cadastre os serviços em Configurações → Agenda para escolher de uma lista.</p>
                        </>) : (
                        <ThemeSelect id={`${formId}-interest`}
                            value={formData.interest}
                            onChange={(e) => setFormData({ ...formData, interest: e.target.value })}
                        >
                            <option value="" className="bg-popover text-popover-foreground">Selecione...</option>
                            {interestOptions.map(option => (
                                <option key={option} value={option} className="bg-popover text-popover-foreground">{option}</option>
                            ))}
                        </ThemeSelect>
                        )}
                    </div>

                    <div className="col-span-2 md:col-span-1 space-y-1">
                        <ThemeLabel htmlFor={`${formId}-campaign`}>Campanha</ThemeLabel>
                        <ThemeInput id={`${formId}-campaign`}
                            value={formData.utm_campaign || ''}
                            onChange={e => setFormData({ ...formData, utm_campaign: e.target.value })}
                            placeholder="Ex.: ansiedade-novembro"
                            maxLength={120}
                        />
                    </div>

                    <div className="col-span-2 md:col-span-1 space-y-1">
                        <ThemeLabel htmlFor={`${formId}-unit`}>Unidade</ThemeLabel>
                        <ThemeInput id={`${formId}-unit`}
                            value={formData.unit || ''}
                            onChange={e => setFormData({ ...formData, unit: e.target.value })}
                            placeholder="Ex.: Zona Sul, Online"
                            maxLength={80}
                        />
                    </div>

                    <div className="col-span-2 space-y-1">
                        <ThemeLabel htmlFor={`${formId}-source`}>Origem</ThemeLabel>
                        <ThemeInput id={`${formId}-source`}
                            list={`${formId}-source-options`}
                            value={formData.source || ''}
                            onChange={e => setFormData({ ...formData, source: e.target.value })}
                            placeholder="Ex.: Instagram, WhatsApp, Indicação"
                            maxLength={80}
                        />
                        <datalist id={`${formId}-source-options`}>
                            {LEAD_SOURCE_SUGGESTIONS.map(option => <option key={option} value={option} />)}
                        </datalist>
                    </div>

                    <DialogFooter className="col-span-2 border-t border-border pt-4 mt-2 flex items-center justify-end gap-3">
                        <Button variant="ghost" type="button" onClick={onClose} className="h-12 px-6 text-muted-foreground hover:text-foreground hover:bg-muted font-bold rounded-[var(--radius-panel)] transition-all">
                            Cancelar
                        </Button>
                        <Button type="submit" disabled={loading} size="lg" className="w-full sm:w-auto">
                            {loading ? (
                                <Loader2 className="h-4 w-4 animate-spin" />
                            ) : (
                                <User className="h-4 w-4" aria-hidden="true" />
                            )}
                            {lead ? 'Salvar Alterações' : (isPerson ? 'Cadastrar contato' : 'Cadastrar Lead')}
                        </Button>
                    </DialogFooter>
                </form>
            </DialogContent>
        </Dialog>
    );
}

