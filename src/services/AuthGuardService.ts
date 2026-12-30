import { createHmac } from 'node:crypto';
import { createAdminClient } from '@/lib/supabase/admin';
import { AUTH_ATTEMPT_RETENTION_DAYS, AUTH_LIMITS, type AuthBucket } from '@/config/auth-guard';

/**
 * Failed sign-in and link-redemption counters. A key is the HMAC of the
 * e-mail or address, so no readable value is stored. When the counter storage
 * fails the person is let through: a database outage must not lock everyone
 * out, and Supabase Auth keeps its own limits.
 */
export class AuthGuardService {
    static keyHash(bucket: AuthBucket, value: string): string {
        const secret = process.env.SESSION_SECRET || '';
        return createHmac('sha256', secret).update(`${bucket}:${value.trim().toLowerCase()}`).digest('hex');
    }

    /** First address of the proxy chain; "unknown" shares one bucket, which is the safe side. */
    static clientIp(headers: Pick<Headers, 'get'>): string {
        const forwarded = headers.get('x-vercel-forwarded-for') || headers.get('x-forwarded-for') || headers.get('x-real-ip') || '';
        return forwarded.split(',')[0]?.trim().slice(0, 64) || 'unknown';
    }

    /** The latest end of a lock among the keys, or null when none is locked. */
    static async lockedUntil(keys: Array<{ bucket: AuthBucket; value: string }>): Promise<Date | null> {
        try {
            const supabase = createAdminClient();
            let latest: Date | null = null;
            for (const key of keys) {
                const { data, error } = await supabase.rpc('auth_locked_until', { p_bucket: key.bucket, p_key_hash: this.keyHash(key.bucket, key.value) });
                if (error) throw error;
                if (typeof data === 'string') {
                    const until = new Date(data);
                    if (!latest || until > latest) latest = until;
                }
            }
            return latest;
        } catch {
            console.error('[auth-guard] lock check unavailable');
            return null;
        }
    }

    static async recordFailure(bucket: AuthBucket, value: string): Promise<void> {
        const limit = AUTH_LIMITS[bucket];
        try {
            const { error } = await createAdminClient().rpc('register_auth_failure', {
                p_bucket: bucket, p_key_hash: this.keyHash(bucket, value),
                p_max: limit.max, p_window_seconds: limit.windowSeconds, p_lock_seconds: limit.lockSeconds,
            });
            if (error) throw error;
        } catch {
            console.error('[auth-guard] failure not recorded');
        }
    }

    static async clear(bucket: AuthBucket, value: string): Promise<void> {
        try {
            await createAdminClient().from('auth_attempts').delete().eq('bucket', bucket).eq('key_hash', this.keyHash(bucket, value));
        } catch {
            console.error('[auth-guard] counter not cleared');
        }
    }

    /** Removes old rows that are not locked; called by the daily job. */
    static async purge(now = Date.now()): Promise<void> {
        try {
            const before = new Date(now - AUTH_ATTEMPT_RETENTION_DAYS * 86_400_000).toISOString();
            await createAdminClient().from('auth_attempts').delete().lt('updated_at', before)
                .or(`locked_until.is.null,locked_until.lt.${new Date(now).toISOString()}`);
        } catch {
            console.error('[auth-guard] purge failed');
        }
    }
}
