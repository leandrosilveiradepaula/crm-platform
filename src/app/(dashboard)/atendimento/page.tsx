import { PageHeader } from '@/components/layout/PageHeader';
import { ServiceInbox } from '@/components/inbox/ServiceInbox';
import { DEFAULT_LEAD_FUNNEL } from '@/config/lead-funnel';
import { getLeadFunnel } from '../leads/actions';
import { getInboxConversations } from './actions';

export const metadata = {
    title: 'Conversas',
};

export default async function ServiceInboxPage({ searchParams }: { searchParams: Promise<{ conversa?: string | string[] }> }) {
    const requested = (await searchParams).conversa;
    const initialConversationId = typeof requested === 'string' && /^[0-9a-f-]{36}$/i.test(requested) ? requested : null;
    const [inbox, funnel] = await Promise.all([
        getInboxConversations().catch((error: unknown) => (error instanceof Error && error.message.startsWith('Forbidden') ? 'forbidden' as const : 'unavailable' as const)),
        getLeadFunnel().catch(() => DEFAULT_LEAD_FUNNEL),
    ]);

    return (
        <div className="flex-1 space-y-6 pb-10">
            <PageHeader
                title="Atendimento"
                description="Conversas dos leads em um só lugar: o assistente virtual responde primeiro e a equipe assume quando precisar."
            />
            {typeof inbox === 'object' ? (
                <ServiceInbox initialConversations={inbox.conversations} userId={inbox.userId} userName={inbox.userName} funnel={funnel} slaMinutes={inbox.slaMinutes} serverNow={inbox.serverNow} initialConversationId={initialConversationId} />
            ) : (
                <p role="status" className="rounded-[var(--radius-panel)] border border-border bg-card p-6 ds-type-body text-muted-foreground">
                    {inbox === 'forbidden'
                        ? 'Seu perfil não tem acesso à central de atendimento. Fale com um administrador da organização.'
                        : 'Não foi possível carregar as conversas agora. Tente de novo em instantes.'}
                </p>
            )}
        </div>
    );
}
