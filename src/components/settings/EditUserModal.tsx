import React, { useState } from 'react';
import { X, Save, AlertCircle } from 'lucide-react';
import { toast } from 'sonner';
import type { TeamMember } from '@/services/TeamService';
import { updateTeamMember } from '@/app/(dashboard)/settings/actions';
import { useWorkspaceLayout } from '@/components/providers/WorkspaceLayoutProvider';
import { roleNeedsProfessional } from '@/config/team-roles';
import { RoleSelect } from './RoleSelect';
import { ProfessionalSelect } from './ProfessionalSelect';

interface EditUserModalProps {
    isOpen: boolean;
    onClose: () => void;
    user: TeamMember | null;
    /** The person editing is this member: their own role stays as it is. */
    isSelf: boolean;
    professionals: Array<{ id: string; name: string }>;
    /** Everyone in the team, to show who each professional is linked to now. */
    linkedTo: TeamMember[];
    onSaved: () => void;
}

const inputClass = 'w-full rounded-[var(--radius-panel)] border border-border bg-background px-4 py-2 text-foreground outline-none transition-all focus:border-primary focus:ring-2 focus:ring-primary';

export const EditUserModal = ({ isOpen, onClose, user, isSelf, professionals, linkedTo, onSaved }: EditUserModalProps) => {
    const care = useWorkspaceLayout() === 'care';
    // The parent remounts this form per person (key), so the fields start from them.
    const [name, setName] = useState(user?.name ?? '');
    const [phone, setPhone] = useState(user?.phone ?? '');
    const [role, setRole] = useState(user?.role ?? 'sales');
    const [professionalId, setProfessionalId] = useState(user?.professionalId ?? '');
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);

    if (!isOpen || !user) return null;

    const linkedNames = Object.fromEntries(linkedTo
        .filter((member) => member.professionalId && member.id !== user.id)
        .map((member) => [member.professionalId as string, member.name]));
    const showProfessional = care && (roleNeedsProfessional(role) || professionalId || user.professionalId);

    const handleSubmit = async (event: React.FormEvent) => {
        event.preventDefault();
        setLoading(true);
        setError(null);
        try {
            const result = await updateTeamMember(user.id, {
                name,
                phone,
                ...(isSelf ? {} : { role }),
                ...(care ? { professionalId: professionalId || null } : {}),
            });
            if (result.success) {
                toast.success('Alterações salvas.');
                onSaved();
                onClose();
            } else {
                setError(result.error);
            }
        } catch {
            setError('Só administradores mudam a equipe.');
        } finally {
            setLoading(false);
        }
    };

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-sm">
            <div role="dialog" aria-modal="true" aria-labelledby="edit-member-title"
                className="relative flex max-h-[92dvh] w-full max-w-lg flex-col overflow-hidden rounded-[var(--radius-panel)] border border-border bg-card shadow-card-ui animate-in fade-in zoom-in duration-200">
                <div className="flex items-center justify-between border-b border-border px-6 py-4">
                    <h3 id="edit-member-title" className="font-bold text-foreground text-section-title">Editar {user.name}</h3>
                    <button onClick={onClose} aria-label="Fechar" className="text-muted-foreground transition-colors hover:text-foreground">
                        <X className="h-5 w-5" />
                    </button>
                </div>

                <form onSubmit={handleSubmit} className="space-y-4 overflow-y-auto p-6">
                    {error && (
                        <div role="alert" className="flex items-center gap-2 rounded-[var(--radius-control)] border border-destructive/20 bg-destructive/10 p-3 text-destructive-readable text-body-ui">
                            <AlertCircle className="h-4 w-4 shrink-0" /> {error}
                        </div>
                    )}

                    <div>
                        <label htmlFor="member-name" className="mb-1 block font-bold text-muted-foreground text-body-ui">Nome</label>
                        <input id="member-name" type="text" required maxLength={160} className={inputClass} value={name} onChange={(e) => setName(e.target.value)} />
                    </div>

                    <div>
                        <p className="mb-1 block font-bold text-muted-foreground text-body-ui">E-mail de acesso</p>
                        <p className="rounded-[var(--radius-panel)] border border-border bg-muted/30 px-4 py-2 text-foreground text-body-ui">{user.email || 'Sem e-mail'}</p>
                        <p className="mt-1 text-muted-foreground text-metadata-ui">O e-mail é o login e não muda por aqui. Para trocar, desative este acesso e convide o e-mail novo.</p>
                    </div>

                    <div>
                        <label htmlFor="member-phone" className="mb-1 block font-bold text-muted-foreground text-body-ui">Telefone (WhatsApp)</label>
                        <input id="member-phone" type="tel" placeholder="ex: 11 99999-9999" maxLength={60} className={inputClass} value={phone} onChange={(e) => setPhone(e.target.value)} />
                    </div>

                    <div>
                        <p className="mb-2 block font-bold text-muted-foreground text-body-ui">Perfil de acesso</p>
                        {isSelf && <p className="mb-2 text-muted-foreground text-metadata-ui">Você não pode mudar o seu próprio perfil. Peça a outro administrador.</p>}
                        <RoleSelect value={role} onChange={setRole} disabled={isSelf} />
                    </div>

                    {showProfessional && (
                        <ProfessionalSelect
                            id="member-professional"
                            value={professionalId}
                            onChange={setProfessionalId}
                            professionals={professionals}
                            required={roleNeedsProfessional(role)}
                            linkedNames={linkedNames}
                        />
                    )}
                    {care && !showProfessional && professionals.length > 0 && (
                        <button type="button" onClick={() => setProfessionalId(professionals[0].id)} className="text-primary underline-offset-2 hover:underline text-metadata-ui">
                            Esta pessoa também atende como profissional da agenda?
                        </button>
                    )}

                    <div className="mt-4 flex justify-end gap-3 border-t border-border pt-4">
                        <button type="button" onClick={onClose} className="rounded-[var(--radius-control)] px-4 py-2 font-medium text-muted-foreground transition-colors hover:bg-muted">
                            Cancelar
                        </button>
                        <button type="submit" disabled={loading}
                            className="flex items-center gap-2 rounded-[var(--radius-control)] bg-primary px-6 py-2 font-bold text-primary-foreground shadow-card-ui transition-all hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50">
                            {loading ? 'Salvando...' : (<><Save className="h-4 w-4" /> Salvar</>)}
                        </button>
                    </div>
                </form>
            </div>
        </div>
    );
};
