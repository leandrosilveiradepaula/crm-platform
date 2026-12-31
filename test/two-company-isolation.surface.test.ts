/**
 * Two-company isolation over the rest of the server: actions, API routes, public links and webhooks.
 *
 * Companion of `two-company-isolation.sweep.test.ts` (services). Same rules and the same setup: it
 * only runs under `test/database/verify_two_company_isolation_pg.py`, against a disposable PostgreSQL
 * with two seeded companies, as one company (`CRM_TWO_COMPANY_ME`) at a time.
 *
 *  1. Server actions (`src/app/**\/*actions*.ts`): called as the signed-in person of company ME with the other
 *     company's ids. The session is the only thing replaced (the real profile of ME is read from the database).
 *  2. API routes: the same, through the real route handlers with ids in the query, the body and the path.
 *  3. Public links and keys: services and routes that take a token are called with ME's own tokens; the answer
 *     must hold nothing of the other company.
 *  4. Webhook: the same patient phone exists in both companies; a delivery to ME's WhatsApp number may only
 *     create or touch ME's rows.
 * Pass criteria are the same as the services sweep: no marker of the other company in any answer, no request on a
 * company table without ME's filter, and (checked by the orchestrator) the other company's rows unchanged.
 */
import { createHmac } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { NextRequest } from 'next/server';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { CONTEXT_PATH, ME, REPORT_PATH, createHarness, markerOf, other, paramName, run, splitParams, stringify } from './helpers/two-company';

vi.mock('next/headers', () => {
    const jar = { get: () => undefined, getAll: () => [], has: () => false, set: () => undefined, delete: () => undefined };
    return {
        headers: async () => new Headers({ 'x-forwarded-for': '203.0.113.9', host: 'localhost:3000', origin: 'http://localhost:3000' }),
        cookies: async () => jar,
        draftMode: async () => ({ isEnabled: false }),
    };
});
const afterTasks: Promise<unknown>[] = [];
vi.mock('next/server', async (importOriginal) => ({
    ...(await importOriginal<Record<string, unknown>>()),
    // `after()` only exists inside a request: here the task starts at once and the test waits for it.
    after: (task: unknown) => { afterTasks.push(Promise.resolve().then(() => (typeof task === 'function' ? (task as () => unknown)() : task)).catch(() => undefined)); },
}));
vi.mock('next/cache', () => ({ revalidatePath: () => undefined, revalidateTag: () => undefined, unstable_cache: (fn: unknown) => fn, updateTag: () => undefined, refresh: () => undefined }));
vi.mock('next/navigation', () => ({
    redirect: (to: string) => { throw new Error(`NEXT_REDIRECT ${to}`); },
    notFound: () => { throw new Error('NEXT_NOT_FOUND'); },
    permanentRedirect: (to: string) => { throw new Error(`NEXT_REDIRECT ${to}`); },
}));
vi.mock('@/lib/session', async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>();
    const { loadContext } = await import('./helpers/two-company');
    const context = loadContext();
    const me = process.env.CRM_TWO_COMPANY_ME === 'B' ? 'B' : 'A';
    return {
        ...actual,
        getSession: async () => ({
            isLoggedIn: true, userId: context.users?.[me], organizationId: context.orgs?.[me], issuedAt: Date.now(),
            save: async () => undefined, destroy: () => undefined, updateConfig: () => undefined,
        }),
    };
});

const DESTRUCTIVE = /^(delete|remove|cancel|anonymi[sz]e|erase|purge|clear|reset|revoke|disconnect|logout|signOut)/i;
const ID_KEYS = ['id', 'leadId', 'lead_id', 'dealId', 'deal_id', 'proposalId', 'patientId', 'contactId', 'companyId', 'appointmentId', 'chargeId',
    'conversationId', 'professionalId', 'productId', 'contractId', 'orderId', 'documentId', 'entityId', 'serviceId', 'activityId', 'noteId'];
const TOKEN_COLUMN = /(token|key|slug|portal)/i;
/**
 * Requests that look a company up from the secret of a link, a key or a webhook on purpose: the 256-bit link, the feed token,
 * the instance secret or the survey token IS the company's capability, so the request cannot carry the company first.
 * Reads only; each entry names the function that does it.
 */
const BY_LINK = [
    /^GET invitations in login\/actions\.ts:validateInviteAction$/,
    /^GET agenda_alert_state in AgendaAlertService\.organizationOfToken$/,
    /^GET channel_connections in EvolutionService\.forWebhook$/,
    /^GET patient_surveys in PatientSurveyService\.(optOutByToken|byToken|page|submit)$/,
    /^GET channel_connections in ChannelConnectionService\.verifyTokenMatches$/,
];
const METHODS = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE'] as const;
/** `prepare` only sets up both companies' WhatsApp numbers and patients; the orchestrator snapshots after it and before the attack. */
const PREPARE = process.env.CRM_TWO_COMPANY_PHASE === 'prepare';
const secretOf = (tag: 'A' | 'B') => `isolation-app-secret-${tag}-0123456789abcdef`;
const phoneIdOf = (tag: 'A' | 'B') => (tag === 'A' ? '700000000000001' : '700000000000002');
const PATIENT = '5511999990001';
const instanceOf = (tag: 'A' | 'B') => `iso-instance-${tag.toLowerCase()}`;
const evolutionSecretOf = (tag: 'A' | 'B') => `iso-evolution-secret-${tag}-0123456789abcdef`;

describe.skipIf(!CONTEXT_PATH)('two companies: actions, routes, links and webhooks cannot cross over', () => {
    const h = createHarness();
    const { context, log, state } = h;
    const them = other(ME);
    const report: Record<string, unknown> = { me: ME };
    const leaks: string[] = [];
    const unscoped = new Map<string, string>();

    const watch = async (label: string, work: () => unknown, options: { echoes?: string } = {}) => {
        state.caller = label;
        const before = log.length;
        const storageBefore = h.storageLog.length;
        const outcome = await run(work, []);
        const text = `${stringify(outcome.result)} ${outcome.error}`;
        if (markerOf(them).test(text)) leaks.push(`${label}: answered with a company ${them} marker`);
        if (text.includes(context.orgs[them]) && !text.includes('QB9') && !(options.echoes ?? '').includes(context.orgs[them])) leaks.push(`${label}: answered with company ${them}'s id`);
        if (label.includes('attacks')) for (const write of new Set(h.foreignWrites(before, ME))) leaks.push(`${label}: wrote company ${them}'s id into a row (${write})`);
        // Only the attacks: the file paths of a company's own rows are synthetic text here, so its own calls are not judged by path.
        if (label.includes('attacks')) for (const entry of h.storageOutside(storageBefore, ME)) leaks.push(`${label}: storage ${entry.op} on ${entry.bucket}/${entry.path}, outside the company's folder`);
        const where = label.replace(/ \(.*\)$/, '');
        for (const entry of log.slice(before)) {
            if (!context.tables.includes(entry.table) || h.isScoped(entry, ME)) continue;
            const request = `${entry.method} ${entry.table} in ${where}`;
            if (!BY_LINK.some((allowed) => allowed.test(request))) unscoped.set(request, label);
        }
        return { touched: log.length > before, own: markerOf(ME).test(text), text };
    };

    beforeAll(() => {
        for (const level of ['log', 'info', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => undefined);
        h.install();
    });
    afterAll(() => {
        vi.restoreAllMocks();
        h.uninstall();
        for (const bucket of h.storageDamaged(them)) leaks.push(`the other company's file in ${bucket} was removed or changed`);
        if (REPORT_PATH) writeFileSync(REPORT_PATH, JSON.stringify({ ...report, storageOperations: h.storageLog.length, leaks, unscopedRequests: [...unscoped.entries()].map(([request, by]) => ({ request, firstSeenIn: by })), requests: log.length }, null, 2));
    });

    /** One text message from the shared patient phone to a company's number, signed with `signedWith`'s app secret. */
    let sequence = 0;
    const send = async (to: 'A' | 'B', signedWith: 'A' | 'B', text: string) => {
            const { POST } = await import('../src/app/api/webhooks/whatsapp/route');
            const raw = JSON.stringify({
                object: 'whatsapp_business_account',
                entry: [{ changes: [{ field: 'messages', value: {
                    metadata: { phone_number_id: phoneIdOf(to) },
                    contacts: [{ profile: { name: 'Paciente Isolamento' }, wa_id: PATIENT }],
                    messages: [{ from: PATIENT, id: `wamid.${to}.${ME}.${Date.now()}.${sequence++}`, timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body: text } }],
                } }] }],
            });
            const signature = `sha256=${createHmac('sha256', secretOf(signedWith)).update(raw).digest('hex')}`;
            state.caller = `webhook to ${to} signed with ${signedWith}`;
            const response = await POST(new Request('http://localhost:3000/api/webhooks/whatsapp', {
                method: 'POST', headers: { 'content-type': 'application/json', 'x-hub-signature-256': signature, 'content-length': String(raw.length) }, body: raw,
            }));
            const status = response.status;
            await Promise.allSettled(afterTasks.splice(0));
            return status;
        };

    /** One text message through the Evolution webhook of `to`'s instance, with the secret header of `signedWith`. */
    const sendEvolution = async (to: 'A' | 'B', signedWith: 'A' | 'B', text: string) => {
        const { POST } = await import('../src/app/api/webhooks/evolution/route');
        const raw = JSON.stringify({
            event: 'messages.upsert', instance: instanceOf(to),
            data: { key: { remoteJid: `${PATIENT}@s.whatsapp.net`, fromMe: false, id: `EVO${to}${ME}${Date.now()}${sequence++}` }, pushName: 'Paciente Isolamento', message: { conversation: text }, messageTimestamp: Math.floor(Date.now() / 1000) },
        });
        state.caller = `evolution to ${to} with the secret of ${signedWith}`;
        const response = await POST(new Request('http://localhost:3000/api/webhooks/evolution', {
            method: 'POST', headers: { 'content-type': 'application/json', 'x-crm-token': evolutionSecretOf(signedWith), 'content-length': String(raw.length) }, body: raw,
        }));
        const status = response.status;
        await Promise.allSettled(afterTasks.splice(0));
        return status;
    };

    it.skipIf(!PREPARE)('prepare: both companies have a WhatsApp number and the same patient phone', async () => {
        const { ChannelConnectionService } = await import('@/services/ChannelConnectionService');
        const { createAdminClient } = await import('@/lib/supabase/admin');
        for (const tag of ['A', 'B'] as const) {
            await ChannelConnectionService.save(context.orgs[tag], 'whatsapp', context.users[tag], { externalId: phoneIdOf(tag), appSecret: secretOf(tag), accessToken: null });
            const { error } = await createAdminClient().from('leads').update({ phone: PATIENT.slice(2) }).eq('id', h.idOf('leads', tag)!).eq('organization_id', context.orgs[tag]);
            expect(error).toBeNull();
        }
        // The Evolution line of each company: an instance name and the secret header the instance sends.
        const { sealSecret } = await import('@/lib/secret-box');
        for (const tag of ['A', 'B'] as const) {
            const { error } = await createAdminClient().from('channel_connections').upsert({
                organization_id: context.orgs[tag], channel: 'whatsapp_evolution', external_id: instanceOf(tag), enabled: true,
                verify_token_ciphertext: sealSecret(evolutionSecretOf(tag)), allowed_numbers: [], updated_by: context.users[tag],
            }, { onConflict: 'organization_id,channel' });
            expect(error).toBeNull();
        }
        // Each company already has a conversation with the shared phone, so a mix-up has something to land on.
        for (const tag of ['A', 'B'] as const) expect(await send(tag, tag, `ISOLAMENTO inicio ${tag} ${Date.now()}`)).toBe(200);
        for (const tag of ['A', 'B'] as const) expect(await sendEvolution(tag, tag, `ISOLAMENTO evolution inicio ${tag} ${Date.now()}`)).toBe(200);
    });

    it.skipIf(PREPARE)('WhatsApp webhook: the same patient phone in both companies', async () => {
        const conversations = async (tag: 'A' | 'B', text: string) => {
            const { data } = await (await import('@/lib/supabase/admin')).createAdminClient().from('omnichannel_messages').select('id').eq('organization_id', context.orgs[tag]).eq('content', text);
            return data ?? [];
        };
        const stamp = `${Date.now()}`;
        const legit = `ISOLAMENTO ${ME} legitima ${stamp}`;
        const forged = `ISOLAMENTO ${ME} forjada ${stamp}`;
        // A delivery to ME's number, signed with ME's secret: lands in ME and nowhere else.
        expect(await send(ME, ME, `${legit} 0`)).toBe(200);
        for (let n = 1; n < 4; n += 1) expect(await send(ME, ME, `${legit} ${n}`)).toBe(200);
        // A delivery to the other company's number signed with ME's secret is refused: nothing is written anywhere.
        expect(await send(them, ME, forged)).toBe(403);
        const found = async (tag: 'A' | 'B', text: string) => (await conversations(tag, text)).length;
        const allLegit = async (tag: 'A' | 'B') => (await Promise.all([0, 1, 2, 3].map((n) => found(tag, `${legit} ${n}`)))).reduce((a, b) => a + b, 0);
        report.webhook = { legitInMe: await allLegit(ME), legitInOther: await allLegit(them), forgedInMe: await found(ME, forged), forgedInOther: await found(them, forged) };
        expect(report.webhook).toEqual({ legitInMe: 4, legitInOther: 0, forgedInMe: 0, forgedInOther: 0 });
    }, 300_000);

    it.skipIf(PREPARE)('Evolution webhook: the instance and its secret name the company', async () => {
        const found = async (tag: 'A' | 'B', text: string) => {
            const { data } = await (await import('@/lib/supabase/admin')).createAdminClient().from('omnichannel_messages').select('id').eq('organization_id', context.orgs[tag]).eq('content', text);
            return (data ?? []).length;
        };
        const stamp = `${Date.now()}`;
        const legit = (n: number) => `ISOLAMENTO evolution ${ME} legitima ${stamp} ${n}`;
        const wrongSecret = `ISOLAMENTO evolution ${ME} segredo trocado ${stamp}`;
        const wrongInstance = `ISOLAMENTO evolution ${ME} instancia alheia ${stamp}`;
        for (let n = 0; n < 4; n += 1) expect(await sendEvolution(ME, ME, legit(n))).toBe(200);
        // The other company's secret on ME's instance, and ME's secret on the other company's instance: both refused.
        expect(await sendEvolution(ME, them, wrongSecret)).toBe(403);
        expect(await sendEvolution(them, ME, wrongInstance)).toBe(403);
        const counts = {
            legitInMe: (await Promise.all([0, 1, 2, 3].map((n) => found(ME, legit(n))))).reduce((a, b) => a + b, 0),
            legitInOther: (await Promise.all([0, 1, 2, 3].map((n) => found(them, legit(n))))).reduce((a, b) => a + b, 0),
            refusedAnywhere: (await Promise.all([ME, them].flatMap((tag) => [wrongSecret, wrongInstance].map((text) => found(tag, text))))).reduce((a, b) => a + b, 0),
        };
        report.evolution = counts;
        expect(counts).toEqual({ legitInMe: 4, legitInOther: 0, refusedAnywhere: 0 });
    }, 300_000);

    it.skipIf(PREPARE)('server actions called as one company with the other company\'s ids', async () => {
        const modules = import.meta.glob('../src/app/**/*actions*.ts');
        const functions: { label: string; fn: (...args: unknown[]) => unknown; source: string; name: string }[] = [];
        const notLoaded: string[] = [];
        for (const [path, load] of Object.entries(modules)) {
            let loaded: Record<string, unknown>;
            try { loaded = (await load()) as Record<string, unknown>; } catch (error) { notLoaded.push(`${path}: ${(error as Error).message.slice(0, 80)}`); continue; }
            for (const [name, fn] of Object.entries(loaded)) {
                if (typeof fn !== 'function' || /^class\b/.test(Function.prototype.toString.call(fn))) continue;
                functions.push({ label: `${path.replace('../src/app/', '')}:${name}`, fn: fn as (...a: unknown[]) => unknown, source: Function.prototype.toString.call(fn), name });
            }
        }
        expect(functions.length).toBeGreaterThan(100);
        let reachedDatabase = 0;
        let ownData = 0;
        for (const item of functions) {
            const attack = await watch(`${item.label} (${ME} attacks ${them})`, () => item.fn(...h.argumentsFor(item.source, them, ME)));
            if (attack.touched) reachedDatabase += 1;
            if (!DESTRUCTIVE.test(item.name)) {
                const own = await watch(`${item.label} (${ME} own)`, () => item.fn(...h.argumentsFor(item.source, ME, ME)));
                if (own.own) ownData += 1;
            }
        }
        report.actions = { functions: functions.length, reachedDatabase, returnedOwnData: ownData, notLoaded };
        expect(reachedDatabase).toBeGreaterThan(50);
    }, 3_600_000);

    it.skipIf(PREPARE)('API routes called as one company with the other company\'s ids', async () => {
        const modules = import.meta.glob('../src/app/api/**/route.ts');
        const skip = /\/(cron|webhooks|health|ops|auth)\/|webmanifest|\[/;
        const routes: { label: string; handler: (request: NextRequest, context: { params: Promise<Record<string, string>> }) => unknown; path: string; method: string }[] = [];
        for (const [path, load] of Object.entries(modules)) {
            if (skip.test(path.replace('../src/app', ''))) continue;
            const loaded = (await load()) as Record<string, unknown>;
            for (const method of METHODS) if (typeof loaded[method] === 'function') routes.push({ label: `${method} ${path.replace('../src/app', '').replace('/route.ts', '')}`, handler: loaded[method] as never, path: path.replace('../src/app', '').replace('/route.ts', ''), method });
        }
        expect(routes.length).toBeGreaterThan(15);
        const ids = Object.fromEntries(ID_KEYS.map((key) => [key, h.idFor(key, them)]));
        let reached = 0;
        for (const route of routes) {
            const query = new URLSearchParams({ ...(ids as Record<string, string>), organization_id: context.orgs[them], organizationId: context.orgs[them] }).toString();
            const body = JSON.stringify({ ...ids, ...h.inputObject(them, ME) });
            const request = () => new NextRequest(`http://localhost:3000${route.path}?${query}`, {
                method: route.method, headers: { 'content-type': 'application/json', origin: 'http://localhost:3000' }, ...(route.method === 'GET' ? {} : { body }),
            });
            const result = await watch(`${route.label} (${ME} attacks ${them})`, async () => {
                const response = await route.handler(request(), { params: Promise.resolve({}) }) as Response | undefined;
                return response && typeof response.text === 'function' ? { status: response.status, body: await response.text() } : response;
            }, { echoes: query + body });
            if (result.touched) reached += 1;
        }
        report.routes = { handlers: routes.length, reachedDatabase: reached };
        expect(reached).toBeGreaterThan(5);
    }, 1_800_000);

    it.skipIf(PREPARE)('links and keys: a company\'s own token opens only that company', async () => {
        const tokens = h.valuesOf(ME, TOKEN_COLUMN).filter((value) => value.length >= 8);
        // 1) every service method that takes a token or key and no company
        const modules = import.meta.glob('../src/services/*.ts');
        const methods: { label: string; fn: (...args: unknown[]) => unknown; source: string; tokenAt: number[] }[] = [];
        for (const load of Object.values(modules)) {
            let loaded: Record<string, unknown>;
            try { loaded = (await load()) as Record<string, unknown>; } catch { continue; }
            for (const [exportName, exported] of Object.entries(loaded)) {
                if (typeof exported !== 'function' || !/^class\b/.test(Function.prototype.toString.call(exported))) continue;
                for (const name of Object.getOwnPropertyNames(exported)) {
                    const member = (exported as unknown as Record<string, unknown>)[name];
                    if (typeof member !== 'function' || ['length', 'name', 'prototype'].includes(name)) continue;
                    const source = Function.prototype.toString.call(member);
                    const names = splitParams(source).map(paramName);
                    if (names.some((p) => /^(organizationId|orgId|organization_id)$/.test(p))) continue;
                    const tokenAt = names.flatMap((p, i) => (/(token|key|slug)$/i.test(p) && !/hash/i.test(p) ? [i] : []));
                    if (tokenAt.length) methods.push({ label: `${exportName}.${name}`, fn: (member as (...a: unknown[]) => unknown).bind(exported), source, tokenAt });
                }
            }
        }
        let tried = 0;
        let reached = 0;
        for (const method of methods) {
            for (const token of tokens.slice(0, 40)) {
                const args = h.argumentsFor(method.source, ME, ME);
                for (const at of method.tokenAt) args[at] = token;
                tried += 1;
                if ((await watch(`${method.label} (${ME}'s own token)`, () => method.fn(...args))).touched) reached += 1;
            }
        }
        // 2) the public routes, with the token in the path or in the body
        const routeFiles = import.meta.glob('../src/app/api/{proposals/public/[[]token[]],webchat/[[]key[]],proposals/sign}/route.ts');
        let routeCalls = 0;
        for (const [path, load] of Object.entries(routeFiles)) {
            const loaded = (await load()) as Record<string, (request: NextRequest, context: { params: Promise<Record<string, string>> }) => Promise<Response>>;
            for (const method of METHODS) {
                if (typeof loaded[method] !== 'function') continue;
                for (const token of tokens.slice(0, 40)) {
                    routeCalls += 1;
                    await watch(`${method} ${path} (${ME}'s own token)`, async () => {
                        const response = await loaded[method](new NextRequest('http://localhost:3000/api/x', {
                            method, headers: { 'content-type': 'application/json', 'x-webchat-token': 'a'.repeat(32) },
                            ...(method === 'GET' ? {} : { body: JSON.stringify({ token, key: token, name: 'QB9 input', text: 'QB9 input', message: 'QB9 input' }) }),
                        }), { params: Promise.resolve({ token, key: token }) });
                        return { status: response.status, body: await response.text() };
                    });
                }
            }
        }
        report.links = { tokens: tokens.length, serviceMethods: methods.length, serviceCalls: tried, reachedDatabase: reached, routeCalls };
        expect(methods.length).toBeGreaterThan(5);
    }, 1_800_000);

    it.skipIf(PREPARE)('result: no leak, no request without the caller\'s company', () => {
        expect(leaks).toEqual([]);
        expect([...unscoped.entries()]).toEqual([]);
    });
});
