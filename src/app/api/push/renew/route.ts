import { NextResponse } from 'next/server';
import { requireSessionContext } from '@/lib/auth-server';
import { AgendaAlertService } from '@/services/AgendaAlertService';

export const dynamic = 'force-dynamic';

/** The phone renewed its push address (service worker): the old one is replaced for the same person. */
export async function POST(request: Request) {
    const context = await requireSessionContext({ allowOwnAgendaOnly: true }).catch(() => null);
    if (!context) return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
    const body = await request.json().catch(() => null) as { old?: unknown; subscription?: unknown } | null;
    if (!body) return NextResponse.json({ error: 'invalid' }, { status: 400 });
    if (typeof body.old === 'string') await AgendaAlertService.unsubscribe(context.organizationId, context.userId, { endpoint: body.old });
    const ok = await AgendaAlertService.subscribe(context.organizationId, context.userId, body.subscription, request.headers.get('user-agent'));
    return NextResponse.json({ ok }, { status: ok ? 200 : 400 });
}
