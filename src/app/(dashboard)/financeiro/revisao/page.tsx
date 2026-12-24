import { BillingReviewContent } from '@/components/financeiro/BillingReviewContent';
import { requirePermission } from '@/lib/server-authorization';
import { getBillingReview } from './actions';

export const metadata = { title: 'Revisão financeira' };
type Search = { pendencias?: string; antes?: string | string[]; consulta?: string | string[] };
const one = (value: string | string[] | undefined) => typeof value === 'string' ? value : null;

export default async function BillingReviewPage({ searchParams }: { searchParams: Promise<Search> }) {
    await requirePermission('billing:view');
    const params = await searchParams;
    const resolutions = params.pendencias === '1';
    const page = await getBillingReview(one(params.antes), one(params.consulta), resolutions).catch(() => null);
    return <BillingReviewContent page={page} resolutions={resolutions} />;
}
