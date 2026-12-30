import { NextResponse } from 'next/server';
import { SubscriptionService } from '@/services/SubscriptionService';

/**
 * Routes that spend the platform's shared AI key count one use against the
 * plan's monthly AI limit before calling out. Null means go ahead.
 */
export async function aiLimitResponse(organizationId: string): Promise<NextResponse | null> {
    const message = await SubscriptionService.refuse(organizationId, 'ai_calls');
    return message ? NextResponse.json({ error: message }, { status: 429 }) : null;
}
