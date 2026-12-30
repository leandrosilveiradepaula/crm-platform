import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import webpush from 'web-push';
import { createAdminClient } from '@/lib/supabase/admin';
import { OrganizationService } from '@/services/OrganizationService';
import { isSecretBoxReady, openSecret, sealSecret } from '@/lib/secret-box';
import {
    AGENDA_ALERT_LIMITS, AGENDA_ALERT_SETTINGS_KEY, AGENDA_ALERT_THROTTLE_MS, agendaAlertUrl, agendaChanges, bundledAlert, changeAlert, deviceLabel,
    isPushEndpoint, localDayAndHour, reminderAlert, reminderDueNow, sanitizeAgendaAlertPreferences, sanitizeAgendaAlertSettings, summaryAlert, wantsAlert,
    type AgendaAlertPreferences, type AgendaAlertSettings, type AgendaAlertTemplate, type AgendaChange, type WatchedAppointment,
} from '@/config/agenda-alerts';
import { SchedulingService } from './SchedulingService';
import { SessionNoteService } from './SessionNoteService';

type Subscription = { id: string; endpoint: string; p256dh: string; auth: string; device_label: string | null; created_at: string; last_sent_at: string | null };
/** The lease of one check (`token` is its owner) and the bookkeeping of the previous reading. */
type StateRow = { token: string; source: string | null; watched_until: string | null; professional_ids: string[] | null };
type WatchRow = { appointment_key: string; professional_id: string; starts_at: string; patient_name: string | null; service_name: string | null; unit: string | null };

export interface PushDevice { id: string; label: string; createdAt: string; lastSentAt: string | null }
export interface AgendaAlertMessage extends AgendaAlertTemplate { url: string; tag?: string }
export interface AgendaCheckResult { checked: boolean; changes: number; sent: number; reminders: number; summaries: number }

const sha256 = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex');
const text = (value: unknown, max: number) => (typeof value === 'string' ? value.trim().slice(0, max) || null : null);
const PUSH_KEY = /^[A-Za-z0-9_-]{16,200}={0,2}$/;
/** A check holds its organization for at most this long; the lease also frees itself if the server dies. */
const CHECK_LOCK_SECONDS = 120;

const sameSecret = (a: unknown, b: string) => typeof a === 'string' && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b));

function baseUrl(): string {
    const explicit = (process.env.NEXT_PUBLIC_SITE_URL || '').trim().replace(/\/+$/, '');
    if (/^https:\/\//.test(explicit)) return explicit;
    const vercel = (process.env.VERCEL_PROJECT_PRODUCTION_URL || '').trim().replace(/^https?:\/\//, '').replace(/\/+$/, '');
    return vercel ? `https://${vercel}` : explicit || 'http://localhost:3000';
}

let cachedKeys: { publicKey: string; privateKey: string } | null = null;

/**
 * Alertas da agenda no celular. The CRM keeps a reading of each linked
 * professional's next days; every check reads the agenda again (CRM or
 * Clínica Total), tells what changed and sends a notification to the phones
 * of the professional's user. The admin client bypasses RLS, so every
 * statement is keyed by organization.
 */
export class AgendaAlertService {
    // ── Push identity (VAPID) ───────────────────────────────────────────

    /** The CRM's push keys: from the environment when set, otherwise created once and kept sealed in the database. */
    static async keys(): Promise<{ publicKey: string; privateKey: string }> {
        const envPublic = (process.env.VAPID_PUBLIC_KEY || '').trim();
        const envPrivate = (process.env.VAPID_PRIVATE_KEY || '').trim();
        if (envPublic && envPrivate) return { publicKey: envPublic, privateKey: envPrivate };
        if (cachedKeys) return cachedKeys;
        const supabase = createAdminClient();
        const read = async () => {
            const { data } = await supabase.from('web_push_keys').select('public_key,private_key_ciphertext').eq('id', 1).maybeSingle();
            const row = data as { public_key: string; private_key_ciphertext: string } | null;
            return row ? { publicKey: row.public_key, privateKey: openSecret(row.private_key_ciphertext) } : null;
        };
        let keys = await read();
        if (!keys) {
            if (!isSecretBoxReady()) throw new Error('PUSH_NOT_READY');
            const created = webpush.generateVAPIDKeys();
            await supabase.from('web_push_keys').upsert(
                { id: 1, public_key: created.publicKey, private_key_ciphertext: sealSecret(created.privateKey) },
                { onConflict: 'id', ignoreDuplicates: true },
            );
            keys = await read();
            if (!keys) throw new Error('PUSH_NOT_READY');
        }
        cachedKeys = keys;
        return keys;
    }

    static async publicKey(): Promise<string | null> {
        return (await AgendaAlertService.keys().catch(() => null))?.publicKey ?? null;
    }

    // ── Settings and choices ────────────────────────────────────────────

    static async settings(organizationId: string): Promise<AgendaAlertSettings> {
        const { data, error } = await createAdminClient().from('app_settings').select('value')
            .eq('key', AGENDA_ALERT_SETTINGS_KEY).eq('organization_id', organizationId).maybeSingle();
        return sanitizeAgendaAlertSettings(error || !data ? null : (data as { value: unknown }).value);
    }

    static async saveSettings(organizationId: string, input: unknown): Promise<{ success: true; value: AgendaAlertSettings } | { success: false; error: string }> {
        const value = sanitizeAgendaAlertSettings(input);
        const { error } = await createAdminClient().from('app_settings').upsert({
            key: AGENDA_ALERT_SETTINGS_KEY, value, organization_id: organizationId, updated_at: new Date().toISOString(),
        }, { onConflict: 'organization_id,key' });
        if (error) return { success: false, error: 'Não foi possível salvar os alertas.' };
        return { success: true, value };
    }

    static async preferences(organizationId: string, userId: string, settings?: AgendaAlertSettings): Promise<AgendaAlertPreferences> {
        const known = settings ?? await AgendaAlertService.settings(organizationId);
        const { data } = await createAdminClient().from('agenda_alert_preferences').select('preferences')
            .eq('organization_id', organizationId).eq('user_id', userId).maybeSingle();
        return sanitizeAgendaAlertPreferences((data as { preferences: unknown } | null)?.preferences, known);
    }

    static async savePreferences(organizationId: string, userId: string, input: unknown): Promise<AgendaAlertPreferences | null> {
        const settings = await AgendaAlertService.settings(organizationId);
        const value = sanitizeAgendaAlertPreferences(input, settings);
        const { error } = await createAdminClient().from('agenda_alert_preferences').upsert({
            organization_id: organizationId, user_id: userId, preferences: value, updated_at: new Date().toISOString(),
        }, { onConflict: 'organization_id,user_id' });
        return error ? null : value;
    }

    // ── Devices ─────────────────────────────────────────────────────────

    static async devices(organizationId: string, userId: string): Promise<PushDevice[]> {
        const { data } = await createAdminClient().from('push_subscriptions').select('id,device_label,created_at,last_sent_at')
            .eq('organization_id', organizationId).eq('user_id', userId).order('created_at', { ascending: true });
        return ((data || []) as Array<Pick<Subscription, 'id' | 'device_label' | 'created_at' | 'last_sent_at'>>)
            .map((row) => ({ id: row.id, label: row.device_label || 'Aparelho', createdAt: row.created_at, lastSentAt: row.last_sent_at }));
    }

    /** Saves the browser's subscription for this person (a phone moving to another person moves with it). */
    static async subscribe(organizationId: string, userId: string, input: unknown, userAgent: string | null): Promise<boolean> {
        const raw = input && typeof input === 'object' ? input as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } : {};
        const p256dh = raw.keys?.p256dh;
        const auth = raw.keys?.auth;
        if (!isPushEndpoint(raw.endpoint) || typeof p256dh !== 'string' || typeof auth !== 'string' || !PUSH_KEY.test(p256dh) || !PUSH_KEY.test(auth)) return false;
        const supabase = createAdminClient();
        // A known address moves to someone else only with the keys of that very subscription (the same phone signing in as
        // another person has them); knowing the address alone does not take a phone from its owner.
        const { data: known, error: knownError } = await supabase.from('push_subscriptions').select('organization_id,user_id,p256dh,auth').eq('endpoint', raw.endpoint).maybeSingle();
        // Without knowing who has the address the upsert below could take it from its owner.
        if (knownError) return false;
        const owner = known as { organization_id: string; user_id: string; p256dh: string; auth: string } | null;
        if (owner && (owner.organization_id !== organizationId || owner.user_id !== userId) && !(sameSecret(owner.p256dh, p256dh) && sameSecret(owner.auth, auth))) return false;
        const { count } = await supabase.from('push_subscriptions').select('id', { count: 'exact', head: true })
            .eq('organization_id', organizationId).eq('user_id', userId).neq('endpoint', raw.endpoint);
        if ((count ?? 0) >= AGENDA_ALERT_LIMITS.subscriptionsPerUser) {
            // The oldest phone gives its place to the new one.
            const { data: oldest } = await supabase.from('push_subscriptions').select('id').eq('organization_id', organizationId).eq('user_id', userId)
                .order('created_at', { ascending: true }).limit(1).maybeSingle();
            if (oldest) await supabase.from('push_subscriptions').delete().eq('id', (oldest as { id: string }).id).eq('organization_id', organizationId);
        }
        const { error } = await supabase.from('push_subscriptions').upsert({
            organization_id: organizationId, user_id: userId, endpoint: raw.endpoint, p256dh, auth,
            device_label: deviceLabel(userAgent).slice(0, 60), created_at: new Date().toISOString(),
        }, { onConflict: 'endpoint' });
        return !error;
    }

    static async unsubscribe(organizationId: string, userId: string, target: { endpoint?: string; id?: string }): Promise<void> {
        if (!target.id && !target.endpoint) return;
        let query = createAdminClient().from('push_subscriptions').delete().eq('organization_id', organizationId).eq('user_id', userId);
        query = target.id ? query.eq('id', target.id) : query.eq('endpoint', target.endpoint!);
        await query;
    }

    // ── Sending ─────────────────────────────────────────────────────────

    /** Sends to every phone of the person; phones that left (410/404) are forgotten. Answers how many got it. */
    static async sendToUser(organizationId: string, userId: string, message: AgendaAlertMessage): Promise<number> {
        const supabase = createAdminClient();
        const { data } = await supabase.from('push_subscriptions').select('id,endpoint,p256dh,auth')
            .eq('organization_id', organizationId).eq('user_id', userId);
        const subscriptions = (data || []) as Subscription[];
        if (!subscriptions.length) return 0;
        const keys = await AgendaAlertService.keys();
        const payload = JSON.stringify({ title: message.title, body: message.body, url: message.url, tag: message.tag, icon: `/app-icon/${organizationId}/192` });
        let delivered = 0;
        await Promise.all(subscriptions.map(async (subscription) => {
            try {
                await webpush.sendNotification(
                    { endpoint: subscription.endpoint, keys: { p256dh: subscription.p256dh, auth: subscription.auth } },
                    payload,
                    { TTL: 6 * 3600, urgency: 'high', timeout: 10_000, vapidDetails: { subject: baseUrl(), publicKey: keys.publicKey, privateKey: keys.privateKey } },
                );
                delivered += 1;
                await supabase.from('push_subscriptions').update({ last_sent_at: new Date().toISOString() }).eq('id', subscription.id);
            } catch (error) {
                const status = (error as { statusCode?: number }).statusCode;
                if (status === 404 || status === 410) await supabase.from('push_subscriptions').delete().eq('id', subscription.id);
            }
        }));
        return delivered;
    }

    static async sendTest(organizationId: string, userId: string): Promise<number> {
        return AgendaAlertService.sendToUser(organizationId, userId, {
            title: 'Alertas ligados', body: 'Este celular vai receber os seus alertas.', url: '/', tag: 'agenda-test',
        });
    }

    // ── Frequent trigger (pg_cron in the clinic's database) ─────────────

    /** Creates a new code for the frequent trigger; only its hash is kept. Shown once. */
    static async newTriggerToken(organizationId: string): Promise<string> {
        const token = randomBytes(32).toString('hex');
        const { error } = await createAdminClient().from('agenda_alert_state')
            .upsert({ organization_id: organizationId, trigger_token_hash: sha256(token) }, { onConflict: 'organization_id' });
        if (error) throw new Error('Não foi possível criar o código.');
        return token;
    }

    static async triggerStatus(organizationId: string): Promise<{ hasToken: boolean; lastCheck: string | null }> {
        const { data } = await createAdminClient().from('agenda_alert_state').select('trigger_token_hash,checked_at').eq('organization_id', organizationId).maybeSingle();
        const row = data as { trigger_token_hash: string | null; checked_at: string | null } | null;
        return { hasToken: Boolean(row?.trigger_token_hash), lastCheck: row?.checked_at ?? null };
    }

    /** The organization whose code this is, or null. */
    static async organizationOfToken(token: string): Promise<string | null> {
        if (!/^[a-f0-9]{64}$/.test(token)) return null;
        const hash = sha256(token);
        const { data } = await createAdminClient().from('agenda_alert_state').select('organization_id,trigger_token_hash').eq('trigger_token_hash', hash).maybeSingle();
        const row = data as { organization_id: string; trigger_token_hash: string } | null;
        if (!row || !timingSafeEqual(Buffer.from(row.trigger_token_hash), Buffer.from(hash))) return null;
        return row.organization_id;
    }

    // ── Checking the agenda ─────────────────────────────────────────────

    /**
     * Claims the next check of the organization, one at a time: null when another check is running (even when forced)
     * or, unless forced, when one ran a few minutes ago. Answers the lease (its token is needed to save and to free it)
     * and the previous reading's bookkeeping.
     */
    private static async claim(organizationId: string, now: number, force: boolean): Promise<StateRow | null> {
        const { data, error } = await createAdminClient().rpc('claim_agenda_alert_check', {
            p_organization_id: organizationId, p_now: new Date(now).toISOString(),
            p_throttle_seconds: force ? 0 : Math.round(AGENDA_ALERT_THROTTLE_MS / 1000), p_lock_seconds: CHECK_LOCK_SECONDS,
        });
        const row = !error && Array.isArray(data) ? data[0] as { out_token: string; out_source: string | null; out_watched_until: string | null; out_professional_ids: string[] | null } | undefined : undefined;
        return row?.out_token ? { token: row.out_token, source: row.out_source, watched_until: row.out_watched_until, professional_ids: row.out_professional_ids } : null;
    }

    /**
     * Saves the reading and its bookkeeping in one transaction, only for the owner of a live lease (`token`; without one,
     * only while no check holds the organization). False when it could not be saved or the lease was lost: the previous
     * reading stays whole.
     */
    private static async saveReading(organizationId: string, token: string | null, reading: { source: string | null; watchedUntil: string | null; professionalIds: string[]; items: WatchedAppointment[] }): Promise<boolean> {
        const { data, error } = await createAdminClient().rpc('replace_agenda_alert_watch', {
            p_organization_id: organizationId, p_lock_token: token, p_source: reading.source, p_watched_until: reading.watchedUntil, p_professional_ids: reading.professionalIds,
            p_rows: reading.items.map((item) => ({
                appointment_key: item.key, professional_id: item.professionalId, starts_at: item.start,
                patient_name: item.patient, service_name: item.service, unit: item.unit,
            })),
        });
        return !error && data === true;
    }

    /**
     * Reads the agenda of the linked professionals that have a phone with
     * alerts, sends what changed since the last reading, the reminders due
     * and the summary of the day. The first reading only takes note.
     */
    static async check(organizationId: string, options: { now?: number; force?: boolean } = {}): Promise<AgendaCheckResult> {
        const now = options.now ?? Date.now();
        const result: AgendaCheckResult = { checked: false, changes: 0, sent: 0, reminders: 0, summaries: 0 };
        const settings = await AgendaAlertService.settings(organizationId);
        if (!settings.enabled) return result;
        const supabase = createAdminClient();
        const links = (await SessionNoteService.settings(organizationId)).professionalUsers;
        const { data: subs, error: subsError } = await supabase.from('push_subscriptions').select('user_id').eq('organization_id', organizationId);
        // A phone list that did not load must not look like "nobody has a phone" (that forgets the last reading).
        if (subsError) return result;
        const withPhone = new Set(((subs || []) as Array<{ user_id: string }>).map((row) => row.user_id.toLowerCase()));
        // A professional id longer than the table keeps would make every save fail for the whole organization.
        const watched = Object.entries(links).filter(([professional, user]) => withPhone.has(user) && professional.length <= 40);
        if (!watched.length) {
            // Nobody to tell: forget the last reading, so the next one starts fresh instead of reporting old changes.
            await AgendaAlertService.saveReading(organizationId, null, { source: null, watchedUntil: null, professionalIds: [], items: [] });
            return result;
        }
        const state = await AgendaAlertService.claim(organizationId, now, Boolean(options.force));
        if (!state) return result;
        result.checked = true;
        try {
            return await AgendaAlertService.compareAndSend(organizationId, { now, settings, links, watched, state, result });
        } finally {
            // Frees the organization for the next check, but only the lease this check owns: one that outlived its lease
            // must not free the one of the check that took over (the lease also expires by itself).
            await supabase.rpc('release_agenda_alert_check', { p_organization_id: organizationId, p_lock_token: state.token });
        }
    }

    /** The part of a check that runs while the organization is held: read, compare, save, send. */
    private static async compareAndSend(organizationId: string, run: {
        now: number; settings: AgendaAlertSettings; links: Record<string, string>; watched: Array<[string, string]>; state: StateRow; result: AgendaCheckResult;
    }): Promise<AgendaCheckResult> {
        const { now, settings, links, watched, state, result } = run;
        const supabase = createAdminClient();
        const scheduling = await SchedulingService.settings(organizationId);
        if (scheduling.provider === 'none') return result;
        const until = now + settings.horizonDays * 86_400_000;
        const professionalIds = watched.map(([professional]) => professional).slice(0, 200);
        const read = await SchedulingService.agendaBetween(organizationId, scheduling, new Date(now - 3_600_000).toISOString(), new Date(until).toISOString(), { professionalIds, now })
            .catch(() => null);
        // An incomplete reading would look like cancellations: nothing is compared until a full one comes back.
        if (!read || read.truncated) return result;
        const current: WatchedAppointment[] = read.appointments
            .filter((item) => item.status === 'confirmed' && item.professionalId && professionalIds.includes(item.professionalId))
            .map((item) => ({
                key: item.id.slice(0, 80), professionalId: item.professionalId!, start: new Date(item.start).toISOString(),
                patient: text(item.leadName, 80), service: text(item.serviceName, 80), unit: text(item.unit, 80),
            }));

        const { data: rows, error: watchError } = await supabase.from('agenda_alert_watch').select('appointment_key,professional_id,starts_at,patient_name,service_name,unit')
            .eq('organization_id', organizationId).limit(10_000);
        // Without the last reading everything would look new: nothing is compared or sent.
        if (watchError) return result;
        const previous: WatchedAppointment[] = ((rows || []) as WatchRow[]).map((row) => ({
            key: row.appointment_key, professionalId: row.professional_id, start: new Date(row.starts_at).toISOString(),
            patient: row.patient_name, service: row.service_name, unit: row.unit,
        }));
        const fresh = !state.watched_until || state.source !== read.source;
        // Only professionals watched last time can have changes (one just linked starts with a silent reading).
        const known = new Set(state.professional_ids || []);
        const changes = fresh ? [] : agendaChanges(
            previous.filter((item) => known.has(item.professionalId)),
            current.filter((item) => known.has(item.professionalId)),
            { now, watchedUntil: Math.min(Date.parse(state.watched_until!), until) },
        );

        // Saved before anything is sent, all or nothing: a reading that could not be saved sends nothing and the next check compares again.
        const saved = await AgendaAlertService.saveReading(organizationId, state.token, { source: read.source, watchedUntil: new Date(until).toISOString(), professionalIds, items: current });
        if (!saved) return result;

        const users = Array.from(new Set(watched.map(([, user]) => user)));
        const { data: prefRows } = await supabase.from('agenda_alert_preferences').select('user_id,preferences')
            .eq('organization_id', organizationId).in('user_id', users);
        const prefs = new Map(users.map((user) => [user, sanitizeAgendaAlertPreferences(null, settings)]));
        for (const row of (prefRows || []) as Array<{ user_id: string; preferences: unknown }>) {
            prefs.set(row.user_id.toLowerCase(), sanitizeAgendaAlertPreferences(row.preferences, settings));
        }
        const timeZone = scheduling.timeZone;

        // What changed, per person.
        result.changes = changes.length;
        const byUser = new Map<string, AgendaChange[]>();
        for (const change of changes) {
            const user = links[change.item.professionalId];
            const preference = user ? prefs.get(user) : null;
            if (!user || !preference || !wantsAlert(settings, preference, change.kind)) continue;
            byUser.set(user, [...(byUser.get(user) || []), change]);
        }
        for (const [user, list] of byUser) {
            if (list.length > AGENDA_ALERT_LIMITS.perRun) {
                result.sent += await AgendaAlertService.sendToUser(organizationId, user, { ...bundledAlert(list.length), url: '/minha-agenda', tag: 'agenda-bundle' }).catch(() => 0);
                continue;
            }
            for (const change of list) {
                result.sent += await AgendaAlertService.sendToUser(organizationId, user, {
                    ...changeAlert(settings, change, timeZone, now), url: agendaAlertUrl(change.item.start, timeZone), tag: `agenda-${change.item.key}`,
                }).catch(() => 0);
            }
        }

        // Reminders before each session (once each; a moved session gets a new one).
        for (const item of current) {
            const user = links[item.professionalId];
            const preference = user ? prefs.get(user) : null;
            if (!user || !preference || !wantsAlert(settings, preference, 'reminder') || !reminderDueNow(item.start, preference.reminderMinutes, now)) continue;
            if (!await AgendaAlertService.firstTime(organizationId, user, 'reminder', `${item.key}@${item.start}`)) continue;
            const minutes = Math.max(1, Math.round((Date.parse(item.start) - now) / 60_000));
            result.reminders += await AgendaAlertService.sendToUser(organizationId, user, {
                ...reminderAlert(settings, item, minutes, timeZone), url: agendaAlertUrl(item.start, timeZone), tag: `reminder-${item.key}`,
            }).catch(() => 0);
        }

        // Summary of the day, from the chosen hour on (once a day, only with sessions still ahead).
        const local = localDayAndHour(now, timeZone);
        if (local.hour >= settings.summaryHour) {
            for (const user of users) {
                const preference = prefs.get(user);
                if (!preference || !wantsAlert(settings, preference, 'dailySummary')) continue;
                const today = current.filter((item) => links[item.professionalId] === user && Date.parse(item.start) > now
                    && localDayAndHour(Date.parse(item.start), timeZone).date === local.date);
                if (!today.length) continue;
                if (!await AgendaAlertService.firstTime(organizationId, user, 'dailySummary', local.date)) continue;
                result.summaries += await AgendaAlertService.sendToUser(organizationId, user, {
                    ...summaryAlert(settings, today, timeZone, now), url: '/minha-agenda', tag: `summary-${local.date}`,
                }).catch(() => 0);
            }
        }
        await supabase.from('agenda_alert_log').delete().eq('organization_id', organizationId).lt('sent_at', new Date(now - 3 * 86_400_000).toISOString());
        return result;
    }

    /** Records an alert that goes out once; false when it already went. */
    private static async firstTime(organizationId: string, userId: string, kind: 'reminder' | 'dailySummary', ref: string): Promise<boolean> {
        const { data, error } = await createAdminClient().from('agenda_alert_log')
            .upsert({ organization_id: organizationId, user_id: userId, kind, ref: ref.slice(0, 120) }, { onConflict: 'organization_id,user_id,kind,ref', ignoreDuplicates: true })
            .select('ref');
        return !error && Array.isArray(data) && data.length > 0;
    }

    /** Every organization with a phone that accepted alerts (daily run). */
    static async runAll(options: { now?: number; force?: boolean } = {}): Promise<{ organizations: number; sent: number }> {
        const { data } = await createAdminClient().from('push_subscriptions').select('organization_id').limit(5000);
        const blocked = await OrganizationService.blockedIds(options.now);
        const organizations = Array.from(new Set(((data || []) as Array<{ organization_id: string }>).map((row) => row.organization_id))).filter((id) => !blocked.has(id));
        let sent = 0;
        for (const organizationId of organizations) {
            const result = await AgendaAlertService.check(organizationId, options).catch(() => null);
            sent += result ? result.sent + result.reminders + result.summaries : 0;
        }
        return { organizations: organizations.length, sent };
    }
}
