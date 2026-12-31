/**
 * Two-company isolation over the scheduled jobs (real PostgreSQL, synthetic data).
 *
 * The jobs under `/api/cron/*` are the only code that walks every company in one run. They are called here with both
 * companies seeded, with the outside world recorded instead of reached. Pass criteria:
 *   1. every route refuses a call without the right secret and answers the right one;
 *   2. nothing a route answers names a company, a person or a number;
 *   3. nothing sent to an outside service carries the other company's data: a message that names company X's patient
 *      leaves with company X's credentials only (the orchestrator also checks that no row refers to another company's row).
 *
 * Runs once (not per company) and only when `test/database/verify_two_company_isolation_pg.py` starts it.
 */
import { writeFileSync } from 'node:fs';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { CONTEXT_PATH, REPORT_PATH, createHarness, markerOf, stringify, type Tag } from './helpers/two-company';

const RUN = process.env.CRM_TWO_COMPANY_PHASE === 'cron';
const SECRET = 'isolation-cron-secret-0123456789';
const TAGS: Tag[] = ['A', 'B'];
const PHONE_ID: Record<Tag, string> = { A: '710000000000001', B: '710000000000002' };
const TOKEN: Record<Tag, string> = { A: 'iso-cron-token-A', B: 'iso-cron-token-B' };
// Inactivity first: the reminders write a fresh message to the same conversation.
const ROUTES = ['lead-inactivity', 'agenda-alerts', 'appointment-reminders', 'monthly-pix-issuance', 'professional-payouts'];

vi.mock('next/server', async (importOriginal) => {
    const original = await importOriginal<typeof import('next/server')>();
    return { ...original, after: (task: unknown) => { void (typeof task === 'function' ? (task as () => unknown)() : task); } };
});

describe.skipIf(!CONTEXT_PATH || !RUN)('two companies: scheduled jobs keep them apart', () => {
    const h = createHarness();
    const { context, outbound } = h;
    const report: Record<string, unknown> = {};
    const leaks: string[] = [];

    beforeAll(() => {
        for (const level of ['log', 'info', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => undefined);
        process.env.CRON_SECRET = SECRET;
        h.options.recordOutbound = true;
        h.install();
    });
    afterAll(() => {
        vi.restoreAllMocks();
        h.uninstall();
        if (REPORT_PATH) writeFileSync(REPORT_PATH, JSON.stringify({ ...report, leaks, unscopedRequests: [] }, null, 2));
    });


    /** Turns every job on for both companies and gives each one a due appointment with its own WhatsApp line. */
    const arrange = async () => {
        const { createAdminClient } = await import('@/lib/supabase/admin');
        const { ChannelConnectionService } = await import('@/services/ChannelConnectionService');
        const { sanitizePaymentSettings, PAYMENT_SETTINGS_KEY } = await import('@/config/payment');
        const { sanitizeSchedulingSettings, SCHEDULING_SETTINGS_KEY } = await import('@/config/scheduling');
        const { sanitizePayoutSettings, PROFESSIONAL_PAYOUT_SETTINGS_KEY } = await import('@/config/professional-payouts');
        const { sanitizePatientSurveySettings, PATIENT_SURVEY_SETTINGS_KEY } = await import('@/config/patient-survey');
        const { sanitizeAgendaAlertSettings, AGENDA_ALERT_SETTINGS_KEY } = await import('@/config/agenda-alerts');
        const db = createAdminClient();
        const now = Date.now();
        const iso = (offsetMs: number) => new Date(now + offsetMs).toISOString();
        for (const tag of TAGS) {
            const org = context.orgs[tag];
            const payment = sanitizePaymentSettings({});
            payment.monthlyBilling.automaticPixIssuanceEnabled = true;
            payment.monthlyBilling.startsOn = '2026-01-01';
            payment.monthlyBilling.reminders.enabled = true;
            payment.monthlyBilling.pixRecipient = { key: `pix-${tag.toLowerCase()}@isolation.test`, name: `Clinica ${tag}`, city: 'SAO PAULO' };
            const scheduling = sanitizeSchedulingSettings({});
            scheduling.provider = 'crm';
            scheduling.reminder = { ...scheduling.reminder, enabled: true, sendHour: 0 };
            const settings: Record<string, unknown> = {
                [PAYMENT_SETTINGS_KEY]: payment,
                [SCHEDULING_SETTINGS_KEY]: scheduling,
                [PROFESSIONAL_PAYOUT_SETTINGS_KEY]: { ...sanitizePayoutSettings({}), enabled: true },
                [PATIENT_SURVEY_SETTINGS_KEY]: { ...sanitizePatientSurveySettings({}), enabled: true },
                [AGENDA_ALERT_SETTINGS_KEY]: { ...sanitizeAgendaAlertSettings({}), enabled: true },
                lead_funnel: { inactivityDays: 2 },
            };
            for (const [key, value] of Object.entries(settings)) {
                const { error } = await db.from('app_settings').upsert({ organization_id: org, key, value }, { onConflict: 'organization_id,key' });
                expect(error, `settings ${key} for ${tag}`).toBeNull();
            }
            await ChannelConnectionService.save(org, 'whatsapp', context.users[tag], { externalId: PHONE_ID[tag], appSecret: `iso-app-secret-${tag}-0123456789`, accessToken: TOKEN[tag] });
            const conversation = h.idOf('omnichannel_conversations', tag)!;
            const lead = h.col('omnichannel_conversations', tag, 'lead_id');
            const a = await db.from('omnichannel_conversations').update({ channel: 'whatsapp', external_id: `Z${tag}7cron${Date.now().toString(36)}`, status: 'active', last_inbound_at: iso(-60_000), is_simulated: false, lead_id: lead }).eq('id', conversation).eq('organization_id', org);
            expect(a.error, `conversation of ${tag}`).toBeNull();
            // The lead has waited a long time for the contact's answer, so the inactivity job moves it out of the funnel.
            const old = iso(-30 * 86_400_000);
            const c = await db.from('leads').update({ status: 'Novo', created_at: old, lost_reason: null }).eq('id', lead!).eq('organization_id', org);
            expect(c.error, `lead of ${tag}`).toBeNull();
            // Anything else in the conversation is older still, so the probe is the last word.
            // (Earlier tests may have opened other conversations for the same lead: they are aged too, and this one is the latest.)
            const others = await db.from('omnichannel_conversations').select('id').eq('lead_id', lead!).eq('organization_id', org);
            const ids = ((others.data ?? []) as { id: string }[]).map((row) => row.id);
            await db.from('omnichannel_conversations').update({ last_message_at: iso(3600_000) }).eq('id', conversation).eq('organization_id', org);
            const e = await db.from('omnichannel_messages').update({ created_at: iso(-31 * 86_400_000) }).in('conversation_id', ids).eq('organization_id', org);
            expect(e.error, `older messages of ${tag}`).toBeNull();
            const d = await db.from('omnichannel_messages').insert([{ organization_id: org, conversation_id: conversation, direction: 'outbound', sender_type: 'human', content: `Z${tag}7 inactivity probe`, created_at: old }]);
            expect(d.error, `message of ${tag}`).toBeNull();
            // Due soon, still unanswered; the lead's last contact is old, so the inactivity job has something to move.
            const b = await db.from('appointments').update({ status: 'confirmed', starts_at: iso(3 * 3600_000), ends_at: iso(4 * 3600_000), conversation_id: conversation, lead_id: lead, reminder_sent_at: null, contact_confirmed_at: null })
                .eq('id', h.idOf('appointments', tag)!).eq('organization_id', org);
            expect(b.error, `appointment of ${tag}`).toBeNull();
        }
    };

    it('refuses a call without the secret and answers one with it', async () => {
        await arrange();
        const statuses: Record<string, unknown> = {};
        for (const name of ROUTES) {
            const { GET } = await import(`../src/app/api/cron/${name}/route.ts`) as { GET: (request: Request) => Promise<Response> };
            const url = `http://localhost/api/cron/${name}`;
            for (const header of [undefined, 'Bearer wrong-secret-0123456789', `Bearer ${SECRET.slice(0, -1)}`]) {
                const refused = await GET(new Request(url, { headers: header ? { authorization: header } : {} }));
                expect(refused.status, `${name} with ${header ?? 'no header'}`).toBe(401);
            }
            h.state.caller = `cron ${name}`;
            const before = outbound.length;
            const answered = await GET(new Request(url, { headers: { authorization: `Bearer ${SECRET}` } }));
            const text = await answered.text();
            let counts: unknown = null;
            try { counts = JSON.parse(text); } catch { /* not JSON */ }
            statuses[name] = { status: answered.status, outbound: outbound.length - before, counts };
            for (const tag of TAGS) {
                if (markerOf(tag).test(text) || text.includes(context.orgs[tag])) leaks.push(`cron ${name} answered with company ${tag} data`);
            }
        }
        report.routes = statuses;
        // Every job really walked both companies (a job that skips them would prove nothing).
        for (const name of ROUTES) {
            const counts = (statuses[name] as { counts: Record<string, unknown> | null }).counts ?? {};
            const organizations = (name === 'monthly-pix-issuance' ? (counts.issuance as Record<string, number> | undefined)?.organizations : counts.organizations) as number | undefined;
            if (organizations !== 2) leaks.push(`cron ${name} reached ${organizations ?? 0} companies, expected 2`);
        }
        const { createAdminClient } = await import('@/lib/supabase/admin');
        for (const tag of TAGS) {
            const { data } = await createAdminClient().from('leads').select('status').eq('id', h.col('omnichannel_conversations', tag, 'lead_id')!).eq('organization_id', context.orgs[tag]).maybeSingle();
            if (!data || data.status === 'Novo') leaks.push(`the inactivity job did not move company ${tag}'s waiting lead (status ${data?.status ?? 'missing'})`);
        }
        // Everything that left for an outside service belongs to one company only: its token, its number id and its data.
        const seen = new Set<Tag>();
        for (const entry of outbound) {
            const text = `${entry.url} ${entry.body}`;
            const authorization = entry.headers.authorization ?? '';
            const tags = new Set<Tag>();
            for (const tag of TAGS) {
                if (authorization.includes(TOKEN[tag]) || text.includes(PHONE_ID[tag]) || markerOf(tag).test(text) || text.includes(context.orgs[tag])) tags.add(tag);
            }
            const tokenTag = TAGS.find((tag) => authorization.includes(TOKEN[tag]));
            if (!tokenTag) leaks.push(`${entry.caller}: ${new URL(entry.url).host} request without a company's token`);
            else seen.add(tokenTag);
            if (tags.size > 1) leaks.push(`${entry.caller}: one request to ${new URL(entry.url).host} mixes the data of companies ${[...tags].join(' and ')}`);
        }
        for (const tag of TAGS) if (!seen.has(tag)) leaks.push(`no message left for company ${tag}: the scenario did not reach the sending code`);
        report.outbound = outbound.map((entry) => ({ method: entry.method, host: new URL(entry.url).host, caller: entry.caller }));
        console.info(stringify(report));
    }, 120000);
});
