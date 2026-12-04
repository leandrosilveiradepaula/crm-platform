import { PageHeader } from '@/components/layout/PageHeader';
import { ServiceInbox } from '@/components/inbox/ServiceInbox';
import { DEFAULT_LEAD_FUNNEL } from '@/config/lead-funnel';
import { getLeadConversationId, getLeadFunnel } from '../leads/actions';
import { getInboxConversations } from './actions';
import { receptionDraft } from '@/config/reception-automation';

export const metadata = {
    title: 'Conversas',
};

const ID = /^[0-9a-f-]{36}$/i;

export default async function ServiceInboxPage({ searchParams }: { searchParams: Promise<{ conversa?: string | string[]; lead?: string | string[]; rascunho?: string | string[] }> }) {
    const params = await searchParams;
    const requested = params.conversa;
    // From "Hoje": open the person's latest conversation, optionally with a ready message to read and send.
    const lead = typeof params.lead === 'string' && ID.test(params.lead) ? params.lead : null;
    const initialConversationId = typeof requested === 'string' && ID.test(requested) ? requested
        : lead ? await getLeadConversationId(lead).catch(() => null) : null;
    const [inbox, funnel] = await Promise.all([
        getInboxConversations().catch((error: unknown) => (error instanceof Error && error.message.startsWith('Forbidden') ? 'forbidden' as const : 'unavailable' as const)),
        getLeadFunnel().catch(() => DEFAULT_LEAD_FUNNEL),
    ]);

    return (
        <div className="flex-1 space-y-4 pb-10">
            <PageHeader
                title="Conversas"
                description="A IA responde primeiro; a recepção atende quando a IA pedir ajuda."
            />
            {typeof inbox === 'object' ? (
                <ServiceInbox initialDraft={initialConversationId ? receptionDraft(params.rascunho, inbox.conversations.find((item) => item.id === initialConversationId)?.contactName ?? null) : null}
                    initialConversations={inbox.conversations} userId={inbox.userId} userName={inbox.userName} funnel={funnel} slaMinutes={inbox.slaMinutes} serverNow={inbox.serverNow} initialConversationId={initialConversationId} />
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
