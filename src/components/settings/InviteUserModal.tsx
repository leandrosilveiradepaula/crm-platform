import React, { useState } from 'react';
import { X, Copy, Check, Mail, UserPlus, Loader2 } from 'lucide-react';
import { RoleSelect } from './RoleSelect';
import { ProfessionalSelect } from './ProfessionalSelect';
import { createInvitationAction } from '@/app/(dashboard)/settings/actions';
import { useWorkspaceLayout } from '@/components/providers/WorkspaceLayoutProvider';
import { roleNeedsProfessional } from '@/config/team-roles';
import { toast } from 'sonner';

interface InviteUserModalProps {
    isOpen: boolean;
    onClose: () => void;
    /** Professionals of the Agenda, to say which one a therapist is. */
    professionals: Array<{ id: string; name: string }>;
}

export const InviteUserModal = ({ isOpen, onClose, professionals }: InviteUserModalProps) => {
    const care = useWorkspaceLayout() === 'care';
    const [email, setEmail] = useState('');
    const [role, setRole] = useState('sales');
    const [professionalId, setProfessionalId] = useState('');
    const [copied, setCopied] = useState(false);
    const [loading, setLoading] = useState(false);
    const [inviteLink, setInviteLink] = useState('');

    if (!isOpen) return null;

    // A therapist without a professional would open an empty "Minha agenda".
    const missingProfessional = care && roleNeedsProfessional(role) && professionals.length > 0 && !professionalId;

    const reset = () => { setInviteLink(''); setCopied(false); };
    const close = () => {
        setEmail(''); setRole('sales'); setProfessionalId(''); reset();
        onClose();
    };

    const handleGenerateLink = async () => {
        if (!email.trim()) {
            toast.error('Preencha o e-mail da pessoa.');
            return;
        }
        setLoading(true);
        try {
            const res = await createInvitationAction(email, role, care ? professionalId || null : null);
            if (res.success) {
                setInviteLink(`${window.location.origin}/login?invite_token=${res.inviteId}`);
                toast.success('Convite criado.');
            } else {
                toast.error(res.error || 'Não foi possível criar o convite.');
            }
        } catch {
            toast.error('Só administradores convidam pessoas.');
        } finally {
            setLoading(false);
        }
    };

    const handleCopy = async () => {
        try {
            await navigator.clipboard.writeText(inviteLink);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        } catch {
            toast.error('Não foi possível copiar. Selecione o link e copie.');
        }
    };

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm animate-in fade-in duration-200">
            <div role="dialog" aria-modal="true" aria-labelledby="invite-title"
                className="relative flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-[var(--radius-panel)] border border-border bg-card shadow-card-ui animate-in zoom-in-95 duration-200">
                <div className="flex items-center justify-between border-b border-border bg-muted/20 px-6 py-4">
                    <div className="flex items-center gap-3">
                        <UserPlus className="h-5 w-5 text-primary" aria-hidden="true" />
                        <h3 id="invite-title" className="font-bold text-foreground text-section-title">Convidar pessoa</h3>
                    </div>
                    <button onClick={close} aria-label="Fechar" className="rounded-[var(--radius-control)] p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
                        <X className="h-5 w-5" />
                    </button>
                </div>

                <div className="space-y-6 overflow-y-auto p-6">
                    <div className="space-y-2">
                        <label htmlFor="invite-email" className="font-bold text-muted-foreground text-body-ui">E-mail da pessoa</label>
                        <div className="relative flex">
                            <Mail className="absolute left-3 top-1/2 h-5 w-5 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                            <input
                                id="invite-email"
                                type="email"
                                autoComplete="off"
                                value={email}
                                onChange={(e) => { setEmail(e.target.value); reset(); }}
                                placeholder={care ? 'pessoa@clinica.com.br' : 'colaborador@empresa.com'}
                                className="h-11 w-full rounded-[var(--radius-panel)] border border-border bg-background pl-10 pr-4 text-foreground outline-none transition-all placeholder-muted-foreground/60 focus:border-primary focus:ring-2 focus:ring-primary/40"
                            />
                        </div>
                        <p className="text-muted-foreground text-metadata-ui">É o e-mail que a pessoa vai usar para entrar.</p>
                    </div>

                    <div className="space-y-2">
                        <p className="font-bold text-muted-foreground text-body-ui">Perfil de acesso</p>
                        <RoleSelect value={role} onChange={(next) => { setRole(next); reset(); }} />
                    </div>

                    {care && (roleNeedsProfessional(role) || professionalId) && (
                        <ProfessionalSelect
                            id="invite-professional"
                            value={professionalId}
                            onChange={(next) => { setProfessionalId(next); reset(); }}
                            professionals={professionals}
                            required={roleNeedsProfessional(role)}
                        />
                    )}
                    {care && !roleNeedsProfessional(role) && !professionalId && professionals.length > 0 && (
                        <button type="button" onClick={() => setProfessionalId(professionals[0].id)} className="text-primary underline-offset-2 hover:underline text-metadata-ui">
                            Esta pessoa também atende como profissional da agenda?
                        </button>
                    )}

                    {!inviteLink && (
                        <button
                            onClick={handleGenerateLink}
                            disabled={loading || !email.trim() || missingProfessional}
                            className="flex h-11 w-full items-center justify-center rounded-[var(--radius-panel)] bg-primary font-bold text-primary-foreground transition-all hover:bg-primary/90 disabled:opacity-50"
                        >
                            {loading ? <Loader2 className="h-5 w-5 animate-spin" /> : 'Criar link de convite'}
                        </button>
                    )}

                    {inviteLink && (
                        <div className="rounded-[var(--radius-panel)] border border-primary/20 bg-primary/5 p-4 animate-in slide-in-from-top-4 duration-300">
                            <label htmlFor="invite-link" className="mb-2 block font-bold text-primary text-metadata-ui">Link de convite</label>
                            <div className="flex gap-2">
                                <input id="invite-link" readOnly value={inviteLink} onFocus={(e) => e.currentTarget.select()}
                                    className="min-w-0 flex-1 truncate rounded-[var(--radius-control)] border border-border bg-background px-3 py-2 font-mono text-primary text-metadata-ui" />
                                <button
                                    onClick={handleCopy}
                                    className={`flex items-center gap-2 rounded-[var(--radius-control)] px-4 py-2 font-bold transition-all text-metadata-ui ${copied ? 'bg-success text-success-foreground' : 'bg-primary text-primary-foreground hover:bg-primary/90'}`}
                                >
                                    {copied ? <Check size={14} /> : <Copy size={14} />}
                                    {copied ? 'Copiado' : 'Copiar'}
                                </button>
                            </div>
                            <p className="mt-3 leading-relaxed text-muted-foreground text-metadata-ui">
                                Envie este link para a pessoa (por WhatsApp ou e-mail). Ela cria a senha e já entra com o perfil escolhido. O link vale por 7 dias e aparece em “Convites aguardando” até ser usado.
                            </p>
                        </div>
                    )}
                </div>

                <div className="flex justify-end border-t border-border bg-background px-6 py-4">
                    <button onClick={close} className="rounded-[var(--radius-control)] px-6 py-2 font-medium transition-colors hover:bg-muted text-body-ui">
                        {inviteLink ? 'Concluir' : 'Cancelar'}
                    </button>
                </div>
            </div>
        </div>
    );
};
