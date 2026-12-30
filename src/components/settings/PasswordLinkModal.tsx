'use client';

import React, { useState } from 'react';
import { X, Copy, Check, KeyRound, Loader2 } from 'lucide-react';
import { createPasswordLinkAction } from '@/app/(dashboard)/settings/actions';
import { RESET_LINK_HOURS } from '@/config/password-reset';
import type { TeamMember } from '@/services/TeamService';
import { toast } from 'sonner';

interface PasswordLinkModalProps {
    /** The person who gets a new password; null keeps the dialog closed. */
    member: TeamMember | null;
    onClose: () => void;
}

/** The administrator creates a single-use link for one person and sends it by WhatsApp or e-mail. */
export const PasswordLinkModal = ({ member, onClose }: PasswordLinkModalProps) => {
    const [link, setLink] = useState('');
    const [loading, setLoading] = useState(false);
    const [copied, setCopied] = useState(false);

    if (!member) return null;

    const close = () => { setLink(''); setCopied(false); onClose(); };

    const generate = async () => {
        setLoading(true);
        try {
            const result = await createPasswordLinkAction(member.id);
            if (result.success) {
                setLink(`${window.location.origin}/redefinir-senha/${result.token}`);
                toast.success('Link criado.');
            } else {
                toast.error(result.error);
            }
        } catch {
            toast.error('Só administradores criam links de nova senha.');
        } finally {
            setLoading(false);
        }
    };

    const copy = async () => {
        try {
            await navigator.clipboard.writeText(link);
            setCopied(true);
            setTimeout(() => setCopied(false), 2000);
        } catch {
            toast.error('Não foi possível copiar. Selecione o link e copie.');
        }
    };

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm animate-in fade-in duration-200">
            <div role="dialog" aria-modal="true" aria-labelledby="password-link-title"
                className="relative flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-[var(--radius-panel)] border border-border bg-card shadow-card-ui animate-in zoom-in-95 duration-200">
                <div className="flex items-center justify-between border-b border-border bg-muted/20 px-6 py-4">
                    <div className="flex items-center gap-3">
                        <KeyRound className="h-5 w-5 text-primary" aria-hidden="true" />
                        <h3 id="password-link-title" className="font-bold text-foreground text-section-title">Nova senha para {member.name}</h3>
                    </div>
                    <button onClick={close} aria-label="Fechar" className="rounded-[var(--radius-control)] p-1 text-muted-foreground transition-colors hover:bg-muted hover:text-foreground">
                        <X className="h-5 w-5" />
                    </button>
                </div>

                <div className="space-y-4 overflow-y-auto p-6">
                    {!link && (
                        <>
                            <p className="leading-relaxed text-muted-foreground text-body-ui">
                                Crie um link para {member.name} escolher uma nova senha. O link vale por {RESET_LINK_HOURS} horas e só pode ser usado uma vez.
                                Ao trocar a senha, os acessos já abertos desta pessoa terminam.
                            </p>
                            <button onClick={generate} disabled={loading}
                                className="flex h-11 w-full items-center justify-center rounded-[var(--radius-panel)] bg-primary font-bold text-primary-foreground transition-all hover:bg-primary/90 disabled:opacity-50">
                                {loading ? <Loader2 className="h-5 w-5 animate-spin" /> : 'Criar link de nova senha'}
                            </button>
                        </>
                    )}
                    {link && (
                        <div className="rounded-[var(--radius-panel)] border border-primary/20 bg-primary/5 p-4">
                            <label htmlFor="password-link" className="mb-2 block font-bold text-primary text-metadata-ui">Link de nova senha</label>
                            <div className="flex gap-2">
                                <input id="password-link" readOnly value={link} onFocus={(e) => e.currentTarget.select()}
                                    className="min-w-0 flex-1 truncate rounded-[var(--radius-control)] border border-border bg-background px-3 py-2 font-mono text-primary text-metadata-ui" />
                                <button onClick={copy}
                                    className={`flex items-center gap-2 rounded-[var(--radius-control)] px-4 py-2 font-bold transition-all text-metadata-ui ${copied ? 'bg-success text-success-foreground' : 'bg-primary text-primary-foreground hover:bg-primary/90'}`}>
                                    {copied ? <Check size={14} /> : <Copy size={14} />}
                                    {copied ? 'Copiado' : 'Copiar'}
                                </button>
                            </div>
                            <p className="mt-3 leading-relaxed text-muted-foreground text-metadata-ui">
                                Envie só para {member.name}, por WhatsApp ou e-mail. Este link não aparece de novo: se perder, crie outro (o anterior deixa de valer).
                            </p>
                        </div>
                    )}
                </div>

                <div className="flex justify-end border-t border-border bg-background px-6 py-4">
                    <button onClick={close} className="rounded-[var(--radius-control)] px-6 py-2 font-medium transition-colors hover:bg-muted text-body-ui">
                        {link ? 'Concluir' : 'Cancelar'}
                    </button>
                </div>
            </div>
        </div>
    );
};
