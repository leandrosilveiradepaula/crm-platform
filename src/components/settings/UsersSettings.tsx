'use client';

import { useCallback, useEffect, useState } from 'react';
import { useWorkspaceLayout } from '@/components/providers/WorkspaceLayoutProvider';
import { useAuth } from '@/hooks/useAuth';
import { getTeam, revokeInvitationAction, setTeamMemberActive } from '@/app/(dashboard)/settings/actions';
import type { TeamMember, TeamOverview } from '@/services/TeamService';
import { InviteUserModal } from './InviteUserModal';
import { ArchiveUserModal } from './ArchiveUserModal';
import { PasswordLinkModal } from './PasswordLinkModal';
import { PlanUsageCard } from './PlanUsageCard';
import { EditUserModal } from './EditUserModal';
import { Button } from '@/components/ui/button';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { AlertCircle, CalendarDays, Clock, Copy, Edit2, KeyRound, Loader2, Mail, RefreshCw, UserCheck, UserMinus, UserPlus, Users, X } from 'lucide-react';
import { toast } from 'sonner';
import { roleNeedsProfessional, teamRoleLabel } from '@/config/team-roles';

const ROLE_BADGE: Record<string, string> = {
    admin: 'bg-info/15 text-info border-info/20',
    manager: 'bg-primary/15 text-primary border-primary/20',
    finance: 'bg-warning/15 text-warning-readable border-warning/20',
    sales: 'bg-success/15 text-success-readable border-success/20',
    therapist: 'bg-person-3/15 text-foreground border-person-3/30',
    support: 'bg-warning/15 text-warning-readable border-warning/20',
};

const dateTime = (iso: string) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
const date = (iso: string) => new Date(iso).toLocaleDateString('pt-BR', { day: '2-digit', month: '2-digit' });
const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((part) => part[0]).join('').toUpperCase() || '?';
const inviteLink = (id: string) => `${window.location.origin}/login?invite_token=${id}`;

export function UsersSettings() {
    const care = useWorkspaceLayout() === 'care';
    const { user: currentUser } = useAuth();
    const [team, setTeam] = useState<TeamOverview | null>(null);
    const [loading, setLoading] = useState(true);
    const [errorMsg, setErrorMsg] = useState<string | null>(null);
    const [inviteOpen, setInviteOpen] = useState(false);
    const [archiving, setArchiving] = useState<TeamMember | null>(null);
    const [passwordFor, setPasswordFor] = useState<TeamMember | null>(null);
    const [editing, setEditing] = useState<TeamMember | null>(null);
    const [busy, setBusy] = useState<string | null>(null);

    const fetchTeam = useCallback(() => getTeam()
        .then((result) => {
            if (result.success) { setTeam(result.team); setErrorMsg(null); } else setErrorMsg(result.error);
        })
        .catch(() => setErrorMsg('Só administradores veem e mudam a equipe.'))
        .finally(() => setLoading(false)), []);

    const load = useCallback(() => {
        setLoading(true);
        return fetchTeam();
    }, [fetchTeam]);

    useEffect(() => { void fetchTeam(); }, [fetchTeam]);

    const professionalName = (id: string | null) => (id ? team?.professionals.find((item) => item.id === id)?.name ?? null : null);
    const active = team?.members.filter((member) => member.active) ?? [];
    const inactive = team?.members.filter((member) => !member.active) ?? [];

    const reactivate = async (member: TeamMember) => {
        setBusy(member.id);
        const result = await setTeamMemberActive(member.id, true).catch(() => ({ success: false as const, error: 'Não foi possível reativar.' }));
        setBusy(null);
        if (result.success) { toast.success(`${member.name} pode entrar de novo.`); load(); } else toast.error(result.error);
    };

    const revoke = async (id: string) => {
        setBusy(id);
        const result = await revokeInvitationAction(id).catch(() => ({ success: false as const, error: 'Não foi possível cancelar.' }));
        setBusy(null);
        if (result.success) { toast.success('Convite cancelado. O link não funciona mais.'); load(); } else toast.error(result.error);
    };

    const copy = async (id: string) => {
        try {
            await navigator.clipboard.writeText(inviteLink(id));
            toast.success('Link copiado.');
        } catch {
            toast.error('Não foi possível copiar. Copie o link pela tela de convite.');
        }
    };

    const memberRow = (member: TeamMember) => {
        const isMe = member.id === currentUser?.id;
        const professional = professionalName(member.professionalId);
        const needsLink = member.active && roleNeedsProfessional(member.role) && !professional;
        return (
            <li key={member.id} className="flex flex-col gap-3 rounded-[var(--radius-panel)] border border-border bg-card p-4 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex min-w-0 items-start gap-3">
                    <Avatar className="h-11 w-11 shrink-0 border border-border">
                        <AvatarFallback className="bg-primary/10 font-bold text-primary text-body-ui">{initials(member.name)}</AvatarFallback>
                    </Avatar>
                    <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                            <p className="font-bold text-foreground text-body-ui">{member.name}{isMe && <span className="font-normal text-muted-foreground"> (você)</span>}</p>
                            <Badge className={`rounded-[var(--radius-control)] border px-2 py-0.5 font-bold tracking-normal text-metadata-ui ${ROLE_BADGE[member.role] ?? 'border-border bg-muted text-muted-foreground'}`}>
                                {teamRoleLabel(member.role, care)}
                            </Badge>
                            {!member.active && (
                                <Badge className="rounded-[var(--radius-control)] border border-destructive/20 bg-destructive/10 px-2 py-0.5 font-bold tracking-normal text-destructive-readable text-metadata-ui">Desativado</Badge>
                            )}
                        </div>
                        <p className="truncate text-muted-foreground text-metadata-ui">{member.email || 'Sem e-mail'}{member.phone ? ` · ${member.phone}` : ''}</p>
                        <div className="flex flex-wrap gap-x-4 gap-y-1 text-muted-foreground text-metadata-ui">
                            <span className="inline-flex items-center gap-1"><Clock className="h-3 w-3" aria-hidden="true" />{member.lastSignInAt ? `Último acesso: ${dateTime(member.lastSignInAt)}` : 'Ainda não entrou'}</span>
                            {professional && <span className="inline-flex items-center gap-1"><CalendarDays className="h-3 w-3" aria-hidden="true" />Agenda de {professional}</span>}
                            {needsLink && (
                                <span className="inline-flex items-center gap-1 font-medium text-warning-readable"><AlertCircle className="h-3 w-3" aria-hidden="true" />Falta escolher o profissional da agenda</span>
                            )}
                        </div>
                    </div>
                </div>
                <div className="flex shrink-0 items-center gap-2 self-end sm:self-auto">
                    {member.active ? (
                        <>
                            <Button variant="outline" size="sm" onClick={() => setEditing(member)}>
                                <Edit2 className="mr-2 h-3.5 w-3.5" aria-hidden="true" /> Editar
                            </Button>
                            {!isMe && (
                                <Button variant="outline" size="sm" onClick={() => setPasswordFor(member)}>
                                    <KeyRound className="mr-2 h-3.5 w-3.5" aria-hidden="true" /> Nova senha
                                </Button>
                            )}
                            <Button variant="ghost" size="icon" onClick={() => setArchiving(member)} disabled={isMe}
                                aria-label={`Desativar acesso de ${member.name}`} title={isMe ? 'Você não pode desativar o seu próprio acesso' : 'Desativar acesso'}
                                className="text-muted-foreground hover:bg-destructive/10 hover:text-destructive-readable">
                                <UserMinus className="h-4 w-4" aria-hidden="true" />
                            </Button>
                        </>
                    ) : (
                        <Button variant="outline" size="sm" onClick={() => reactivate(member)} disabled={busy === member.id}>
                            {busy === member.id ? <Loader2 className="mr-2 h-3.5 w-3.5 animate-spin" /> : <UserCheck className="mr-2 h-3.5 w-3.5" aria-hidden="true" />} Reativar
                        </Button>
                    )}
                </div>
            </li>
        );
    };

    return (
        <>
            <InviteUserModal
                isOpen={inviteOpen}
                onClose={() => { setInviteOpen(false); load(); }}
                professionals={team?.professionals ?? []}
            />

            <div className="space-y-6">
                <PlanUsageCard />
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <div className="flex items-center gap-3">
                        <div className="rounded-[var(--radius-panel)] bg-primary/10 p-2.5"><Users className="h-5 w-5 text-primary" /></div>
                        <div>
                            <h3 className="font-bold tracking-tight text-foreground text-section-title">Equipe e acessos</h3>
                            <p className="text-muted-foreground text-metadata-ui">Quem entra no sistema e o que cada pessoa pode ver e fazer.</p>
                        </div>
                    </div>
                    <div className="flex items-center gap-2">
                        <Button onClick={() => setInviteOpen(true)} className="h-11 px-4 font-bold">
                            <UserPlus className="mr-2 h-4 w-4" aria-hidden="true" /> Convidar pessoa
                        </Button>
                        <Button variant="ghost" size="icon" onClick={load} disabled={loading} aria-label="Atualizar lista" className="h-11 w-11 text-muted-foreground">
                            <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
                        </Button>
                    </div>
                </div>

                {loading && !team ? (
                    <div className="flex justify-center p-8"><Loader2 className="h-8 w-8 animate-spin text-primary" /></div>
                ) : errorMsg ? (
                    <div role="alert" className="flex flex-col items-center gap-3 rounded-[var(--radius-panel)] border border-border bg-muted/10 p-8 text-center">
                        <AlertCircle className="h-8 w-8 text-destructive-readable" />
                        <p className="font-bold text-destructive-readable text-body-ui">Não foi possível abrir a equipe</p>
                        <p className="text-muted-foreground text-metadata-ui">{errorMsg}</p>
                        <Button variant="outline" size="sm" onClick={load}>Tentar novamente</Button>
                    </div>
                ) : (
                    <>
                        {team && team.invitations.length > 0 && (
                            <section aria-labelledby="team-invitations" className="space-y-2">
                                <h4 id="team-invitations" className="font-bold text-foreground text-body-ui">Convites aguardando ({team.invitations.length})</h4>
                                <ul className="space-y-2">
                                    {team.invitations.map((invite) => (
                                        <li key={invite.id} className="flex flex-col gap-2 rounded-[var(--radius-panel)] border border-dashed border-border bg-muted/20 p-3 sm:flex-row sm:items-center sm:justify-between">
                                            <div className="min-w-0">
                                                <p className="flex items-center gap-2 truncate font-medium text-foreground text-body-ui"><Mail className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden="true" />{invite.email}</p>
                                                <p className="text-muted-foreground text-metadata-ui">
                                                    {teamRoleLabel(invite.role, care)}
                                                    {professionalName(invite.professionalId) ? ` · agenda de ${professionalName(invite.professionalId)}` : ''}
                                                    {` · vale até ${date(invite.expiresAt)}`}
                                                </p>
                                            </div>
                                            <div className="flex shrink-0 gap-2 self-end sm:self-auto">
                                                <Button variant="outline" size="sm" onClick={() => copy(invite.id)}><Copy className="mr-2 h-3.5 w-3.5" aria-hidden="true" /> Copiar link</Button>
                                                <Button variant="ghost" size="sm" onClick={() => revoke(invite.id)} disabled={busy === invite.id} className="text-muted-foreground hover:text-destructive-readable">
                                                    <X className="mr-1 h-3.5 w-3.5" aria-hidden="true" /> Cancelar
                                                </Button>
                                            </div>
                                        </li>
                                    ))}
                                </ul>
                            </section>
                        )}

                        <section aria-labelledby="team-active" className="space-y-2">
                            <h4 id="team-active" className="font-bold text-foreground text-body-ui">Com acesso ({active.length})</h4>
                            {active.length === 0 ? (
                                <p className="rounded-[var(--radius-panel)] border border-dashed border-border p-6 text-center text-muted-foreground text-body-ui">Ninguém ainda. Use “Convidar pessoa”.</p>
                            ) : (
                                <ul className="space-y-2">{active.map(memberRow)}</ul>
                            )}
                        </section>

                        {inactive.length > 0 && (
                            <section aria-labelledby="team-inactive" className="space-y-2">
                                <h4 id="team-inactive" className="font-bold text-foreground text-body-ui">Acesso desativado ({inactive.length})</h4>
                                <p className="text-muted-foreground text-metadata-ui">Não entram mais no sistema. O histórico continua guardado.</p>
                                <ul className="space-y-2">{inactive.map(memberRow)}</ul>
                            </section>
                        )}
                    </>
                )}
            </div>

            <PasswordLinkModal member={passwordFor} onClose={() => setPasswordFor(null)} />

            <ArchiveUserModal
                isOpen={!!archiving}
                onClose={() => setArchiving(null)}
                user={archiving}
                otherUsers={active}
                professionalName={professionalName(archiving?.professionalId ?? null)}
                onSuccess={load}
            />

            <EditUserModal
                key={editing?.id ?? 'none'}
                isOpen={!!editing}
                onClose={() => setEditing(null)}
                user={editing}
                isSelf={editing?.id === currentUser?.id}
                professionals={team?.professionals ?? []}
                linkedTo={team?.members ?? []}
                onSaved={load}
            />
        </>
    );
}
