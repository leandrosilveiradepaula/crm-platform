import React, { useState } from 'react';
import { X, ChevronDown, UserMinus, Loader2 } from 'lucide-react';
import { toast } from 'sonner';
import type { TeamMember } from '@/services/TeamService';
import { setTeamMemberActive } from '@/app/(dashboard)/settings/actions';
import { useWorkspaceLayout } from '@/components/providers/WorkspaceLayoutProvider';

interface ArchiveUserModalProps {
    isOpen: boolean;
    onClose: () => void;
    user: TeamMember | null;
    /** Active members who may receive open deals (commercial layout). */
    otherUsers: TeamMember[];
    /** Professional of the Agenda this person is, when linked. */
    professionalName?: string | null;
    onSuccess: () => void;
}

/** Turns a person's access off. Nothing is deleted and the access can be turned back on. */
export const ArchiveUserModal = ({ isOpen, onClose, user, otherUsers, professionalName, onSuccess }: ArchiveUserModalProps) => {
    const care = useWorkspaceLayout() === 'care';
    const [newOwnerId, setNewOwnerId] = useState<string>('none');
    const [loading, setLoading] = useState(false);

    if (!isOpen || !user) return null;

    const handleArchive = async () => {
        setLoading(true);
        try {
            const result = await setTeamMemberActive(user.id, false, !care && newOwnerId !== 'none' ? newOwnerId : null);
            if (result.success) {
                toast.success(`Acesso de ${user.name} desativado.`);
                onSuccess();
                onClose();
            } else {
                toast.error(result.error);
            }
        } catch {
            toast.error('Só administradores mudam a equipe.');
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="fixed inset-0 z-[60] flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm animate-in fade-in duration-200">
            <div role="dialog" aria-modal="true" aria-labelledby="deactivate-title"
                className="relative w-full max-w-md overflow-hidden rounded-[var(--radius-panel)] border border-border bg-card shadow-card-ui animate-in zoom-in-95 duration-200">
                <div className="h-1.5 bg-warning" />
                <div className="p-6">
                    <div className="mb-6 flex items-start justify-between">
                        <div className="rounded-[var(--radius-panel)] border border-warning/20 bg-warning/10 p-3">
                            <UserMinus className="h-6 w-6 text-warning-readable" aria-hidden="true" />
                        </div>
                        <button onClick={onClose} aria-label="Fechar" className="p-1 text-muted-foreground transition-colors hover:text-foreground">
                            <X className="h-5 w-5" />
                        </button>
                    </div>

                    <div className="mb-6 space-y-2">
                        <h3 id="deactivate-title" className="font-bold tracking-tight text-foreground text-section-title">Desativar acesso de {user.name}?</h3>
                        <ul className="list-disc space-y-1 pl-5 leading-relaxed text-muted-foreground text-body-ui">
                            <li>A pessoa não consegue mais entrar no sistema, inclusive se já estiver com ele aberto.</li>
                            <li>Nada é apagado: {care ? 'conversas, agenda, anotações e histórico' : 'negócios, atividades e histórico'} continuam guardados.</li>
                            {professionalName && <li>Os pacientes de {professionalName} continuam na agenda normalmente.</li>}
                            <li>Dá para reativar depois, em “Acesso desativado”.</li>
                        </ul>
                    </div>

                    {!care && (
                        <div className="mb-6 space-y-2 rounded-[var(--radius-panel)] border border-border bg-muted/30 p-4">
                            <label htmlFor="transfer-owner" className="font-bold text-foreground text-metadata-ui">Negócios desta pessoa</label>
                            <div className="relative">
                                <select id="transfer-owner" value={newOwnerId} onChange={(e) => setNewOwnerId(e.target.value)}
                                    className="w-full cursor-pointer appearance-none rounded-[var(--radius-panel)] border border-border bg-background py-2.5 pl-4 pr-10 font-medium outline-none transition-all focus:ring-2 focus:ring-primary/50 text-body-ui">
                                    <option value="none">Deixar como estão</option>
                                    {otherUsers.filter((u) => u.id !== user.id && u.active).map((u) => (
                                        <option key={u.id} value={u.id}>Passar para {u.name}</option>
                                    ))}
                                </select>
                                <ChevronDown className="pointer-events-none absolute right-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
                            </div>
                        </div>
                    )}

                    <div className="flex flex-col gap-3">
                        <button onClick={handleArchive} disabled={loading}
                            className="flex w-full items-center justify-center gap-2 rounded-[var(--radius-panel)] bg-destructive py-3 font-bold text-destructive-foreground shadow-card-ui transition-all disabled:cursor-not-allowed disabled:opacity-50 text-body-ui">
                            {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Desativar acesso'}
                        </button>
                        <button onClick={onClose} className="w-full rounded-[var(--radius-panel)] border border-border bg-muted py-3 font-bold text-muted-foreground transition-all hover:text-foreground text-body-ui">
                            Cancelar
                        </button>
                    </div>
                </div>
            </div>
        </div>
    );
};
