import { PageHeader } from '@/components/layout/PageHeader';
import { TeamChatWorkspace } from '@/components/inbox/TeamChatWorkspace';
import { requirePermission } from '@/lib/server-authorization';
import { InboxService } from '@/services/InboxService';

export const metadata = {
    title: 'Chat da equipe',
};

export default async function TeamChatPage() {
    const access = await requirePermission('leads:edit').catch(() => null);
    const userName = access ? await InboxService.memberName(access.organizationId, access.userId).catch(() => null) : null;
    return (
        <div className="flex-1 space-y-4 pb-10">
            <PageHeader
                title="Chat da equipe"
                description="Canais por assunto, mensagens diretas e conversas para assumir ou transferir. Só a equipe vê."
            />
            {access ? (
                <TeamChatWorkspace userId={access.userId} userName={userName} />
            ) : (
                <p role="status" className="rounded-[var(--radius-panel)] border border-border bg-card p-6 ds-type-body text-muted-foreground">
                    Seu perfil não tem acesso ao chat da equipe. Fale com um administrador da organização.
                </p>
            )}
        </div>
    );
}
