import type { Metadata } from 'next';
import { getOwnerDashboardByToken } from '@/app/painel/actions';
import { OwnerDashboardScreen } from '@/components/owner-dashboard/OwnerDashboardScreen';

export const dynamic = 'force-dynamic';

export const metadata: Metadata = {
    title: 'Painel',
    // A private link: keep it out of search engines and do not leak it in referrers.
    robots: { index: false, follow: false },
    referrer: 'no-referrer',
};

/**
 * Painel da TV through its own link: no sign-in, read-only, the same numbers
 * as /painel. Made and turned off by an administrator on /painel.
 */
export default async function OwnerTvPage({ params, searchParams }: { params: Promise<{ token: string }>; searchParams: Promise<{ tema?: string }> }) {
    const [{ token }, query] = await Promise.all([params, searchParams]);
    const initial = await getOwnerDashboardByToken(token);
    return <OwnerDashboardScreen initial={initial} dark={query.tema === 'escuro'} token={token} />;
}
