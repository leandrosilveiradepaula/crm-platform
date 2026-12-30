import { NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';

export const dynamic = 'force-dynamic';

/**
 * Answers 200 when the application can reach its database, 503 when it cannot.
 * Public on purpose (an uptime check calls it) and carries no data at all.
 */
export async function GET() {
    const headers = { 'Cache-Control': 'no-store' };
    try {
        const { error } = await createAdminClient().from('organizations').select('id').limit(1);
        if (error) throw error;
        return NextResponse.json({ status: 'ok' }, { headers });
    } catch {
        return NextResponse.json({ status: 'unavailable' }, { status: 503, headers });
    }
}
