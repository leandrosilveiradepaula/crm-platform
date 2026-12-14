import { PixReceiptsContent } from '@/components/financeiro/PixReceiptsContent';
import { requirePermission } from '@/lib/server-authorization';
import { PixReceiptService } from '@/services/PixReceiptService';
import { ServiceAgentLlmService } from '@/services/ServiceAgentLlmService';
import type { ServiceAgentLlmProvider } from '@/config/service-agent-llm';

export const metadata = { title: 'Comprovantes Pix' };

export default async function PixReceiptsPage() {
    const { organizationId } = await requirePermission('billing:confirm');
    let items = [] as Awaited<ReturnType<typeof PixReceiptService.list>>;
    let error: string | null = null;
    let ai: { provider: ServiceAgentLlmProvider; model: string; hasKey: boolean } = { provider: 'anthropic', model: '', hasKey: false };
    try {
        items = await PixReceiptService.list(organizationId);
    } catch {
        error = 'Não foi possível carregar os comprovantes Pix.';
    }
    try {
        const view = await ServiceAgentLlmService.getView(organizationId);
        ai = { provider: view.provider, model: view.model, hasKey: view.hasKey };
    } catch { /* The finance queue remains available for manual review. */ }
    return <PixReceiptsContent items={items} error={error} ai={ai} />;
}
