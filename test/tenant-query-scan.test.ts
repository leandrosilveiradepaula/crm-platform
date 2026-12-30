import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';

/**
 * The server reaches the database through the service role, which ignores row
 * level security: every query on a tenant table must carry the organization
 * itself. This scan reads each `.from('table')` and `.rpc('name')` call in the
 * files that create the service-role client and fails when one has no
 * organization in it. A call that is safe for another reason goes in the
 * allowlist below, with the reason written down.
 *
 * The scan is textual, so it is a net, not a proof: it catches a forgotten
 * filter, not a wrong one. An insert or upsert counts when its payload, built
 * a few lines above, carries the organization.
 */

const ROOT = process.cwd();
const ORGANIZATION = /organization_id|organizationId|org_id/;
const ORGANIZATION_RPC = /organization|p_org|org_id/i;
const PAYLOAD_LOOKBACK_LINES = 45;

function sourceFiles(directory: string, found: string[] = []): string[] {
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
        const path = join(directory, entry.name);
        if (entry.isDirectory()) sourceFiles(path, found);
        else if (/\.(ts|tsx)$/.test(entry.name)) found.push(path);
    }
    return found;
}

/** Index of the character that closes the statement holding a call: a `;` or the bracket that encloses it. */
function statementEnd(source: string, start: number): number {
    let depth = 0;
    let i = start;
    while (i < source.length) {
        const c = source[i];
        if (c === "'" || c === '"') {
            i++;
            while (i < source.length && source[i] !== c) { if (source[i] === '\\') i++; i++; }
        } else if (c === '`') {
            i++;
            while (i < source.length && source[i] !== '`') {
                if (source[i] === '\\') i++;
                else if (source[i] === '$' && source[i + 1] === '{') {
                    let nested = 1;
                    i += 2;
                    while (i < source.length && nested) { if (source[i] === '{') nested++; else if (source[i] === '}') nested--; i++; }
                    continue;
                }
                i++;
            }
        } else if (c === '/' && source[i + 1] === '/') {
            while (i < source.length && source[i] !== '\n') i++;
        } else if (c === '/' && source[i + 1] === '*') {
            i = source.indexOf('*/', i) + 1;
        } else if ('([{'.includes(c)) depth++;
        else if (')]}'.includes(c)) { depth--; if (depth < 0) return i; }
        else if (c === ';' && depth === 0) return i;
        i++;
    }
    return source.length;
}

export interface Finding { key: string; file: string; line: number; target: string; snippet: string }

export function scanSource(file: string, source: string): Finding[] {
    if (!source.includes('createAdminClient')) return [];
    const findings: Finding[] = [];
    const counts = new Map<string, number>();
    const lineOf = (index: number) => source.slice(0, index).split('\n').length;
    const record = (index: number, target: string, window: string) => {
        const base = `${file}::${target}`;
        const n = (counts.get(base) ?? 0) + 1;
        counts.set(base, n);
        findings.push({ key: `${base}::${n}`, file, line: lineOf(index), target, snippet: window.replace(/\s+/g, ' ').slice(0, 130) });
    };

    const tables = /\.from\(\s*['"`]([a-z_0-9]+)['"`]\s*\)/g;
    for (let m = tables.exec(source); m; m = tables.exec(source)) {
        // Storage buckets are scoped by object path, not by column.
        if (/storage\s*$/.test(source.slice(Math.max(0, m.index - 40), m.index))) continue;
        const window = source.slice(m.index, statementEnd(source, m.index + m[0].length));
        if (ORGANIZATION.test(window)) continue;
        if (/\.(insert|upsert)\(/.test(window)) {
            const above = source.slice(0, m.index).split('\n').slice(-PAYLOAD_LOOKBACK_LINES).join('\n');
            if (ORGANIZATION.test(above)) continue;
        }
        record(m.index, m[1], window);
    }

    const rpcs = /\.rpc\(\s*['"`]([a-z_0-9]+)['"`]/g;
    for (let m = rpcs.exec(source); m; m = rpcs.exec(source)) {
        let depth = 0;
        let end = m.index + 4;
        for (; end < source.length; end++) {
            if (source[end] === '(') depth++;
            else if (source[end] === ')') { depth--; if (depth === 0) break; }
        }
        const window = source.slice(m.index, end + 1);
        if (!ORGANIZATION_RPC.test(window)) record(m.index, `rpc:${m[1]}`, window);
    }
    return findings;
}

/**
 * Calls without an organization in them that are safe, and why. Keys are
 * `file::table::n` (the n-th such call of that table in the file).
 */
const ALLOWED: Record<string, string> = {
    // Profiles read or written by the id of the person already authenticated.
    'src/app/(dashboard)/pipeline/proposals/editor/actions.ts::profiles::1': 'owner name of a deal read a few lines above with the organization filter',
    'src/app/actions/theme-actions.ts::profiles::1': 'updates the signed-in person\'s own theme by their verified user id',
    'src/app/actions/theme-actions.ts::profiles::2': 'reads the signed-in person\'s own theme by their verified user id',
    'src/services/DealService.ts::profiles::1': 'role of the verified user id, used to decide what that person may see',
    'src/services/DealService.ts::profiles::2': 'role of the verified user id',
    'src/services/DealService.ts::profiles::3': 'role of the verified user id',
    'src/services/DealService.ts::profiles::4': 'role of the verified user id',
    'src/services/TeamService.ts::profiles::1': 'an e-mail is one Auth account for the whole system, so the invitation check is global by design',
    // Global tables and lookups that start from a secret, not from an organization.
    'src/services/AgendaAlertService.ts::web_push_keys::1': 'one key pair for the whole system, no organization column',
    'src/services/AgendaAlertService.ts::web_push_keys::2': 'one key pair for the whole system, no organization column',
    'src/services/AgendaAlertService.ts::push_subscriptions::1': 'updated by the id of a subscription just loaded for one organization',
    'src/services/AgendaAlertService.ts::push_subscriptions::2': 'deleted by the id of a subscription just loaded for one organization',
    'src/services/ChannelConnectionService.ts::channel_connections::1': 'webhook routing: the external id of the phone number or instance names the organization',
    'src/services/PatientSurveyService.ts::patient_surveys::1': 'public survey link: the random token names one survey',
    'src/services/UserService.ts::invitations::1': 'invitation link: the invitation id is the secret and names the organization',
    'src/services/UserService.ts::invitations::2': 'invitation link: the invitation id is the secret',
    'src/services/UserService.ts::invitations::3': 'invitation link: the invitation id is the secret',
    // Scheduled run over every organization; each row then carries its own organization.
    'src/services/SchedulingService.ts::appointment_series::1': 'daily job over all organizations; every row is handled with its own organization_id',
    // Public links that start from a random token.
    'src/app/(dashboard)/pipeline/dealroom-actions.ts::rpc:get_deal_room_by_token::1': 'public deal room link: the token names one room',
    'src/app/api/proposals/public/[token]/route.ts::rpc:get_proposal_by_public_token::1': 'public proposal link: the token names one proposal',
    'src/app/api/proposals/sign/route.ts::rpc:sign_proposal::1': 'public signature: the token names one proposal',
    'src/app/api/health/route.ts::organizations::1': 'uptime check: reads one id to prove the database answers, returns no data',
    'src/lib/cron-run.ts::cron_runs::1': 'platform table with no organization: one row per scheduled-job run, counts only',
    'src/lib/cron-run.ts::cron_runs::2': 'platform table with no organization: removes job runs past the retention',
    'src/services/OperationsService.ts::cron_runs::1': 'platform table with no organization: last run of one job, for the operator',
    'src/services/OperationsService.ts::cron_runs::2': 'platform table with no organization: recent runs that did not end ok, for the operator',
    'src/services/MfaService.ts::user_mfa::1': 'one person\'s own enrollment, keyed by the person\'s user id (globally unique); the row carries its organization',
    'src/services/MfaService.ts::mfa_recovery_codes::1': 'one person\'s own recovery codes, keyed by the person\'s user id (globally unique); the row carries its organization',
    'src/services/MfaService.ts::user_mfa::2': 'one person\'s own enrollment, keyed by the person\'s user id (globally unique); the row carries its organization',
    'src/services/MfaService.ts::mfa_recovery_codes::2': 'one person\'s own recovery codes, keyed by the person\'s user id (globally unique); the row carries its organization',
    'src/services/MfaService.ts::user_mfa::3': 'one person\'s own enrollment, keyed by the person\'s user id (globally unique); the row carries its organization',
    'src/services/MfaService.ts::mfa_recovery_codes::3': 'one person\'s own recovery codes, keyed by the person\'s user id (globally unique); the row carries its organization',
    'src/services/MfaService.ts::user_mfa::4': 'one person\'s own enrollment, keyed by the person\'s user id (globally unique); the row carries its organization',
    'src/services/MfaService.ts::mfa_recovery_codes::4': 'one person\'s own recovery codes, keyed by the person\'s user id (globally unique); the row carries its organization',
    'src/services/AuthGuardService.ts::auth_attempts::1': 'platform table with no organization: counters are keyed by a hash of the e-mail or address',
    'src/services/AuthGuardService.ts::auth_attempts::2': 'platform table with no organization: purge of expired counters',
    'src/services/AuthGuardService.ts::rpc:auth_locked_until::1': 'platform function with no organization: reads one counter by hashed key',
    'src/services/AuthGuardService.ts::rpc:register_auth_failure::1': 'platform function with no organization: writes one counter by hashed key',
    'src/services/PasswordResetService.ts::password_reset_tokens::1': 'public reset link: the token hash names one row, which carries its own organization',
};

const findings = sourceFiles(join(ROOT, 'src'))
    .flatMap((path) => scanSource(relative(ROOT, path).split('\\').join('/'), readFileSync(path, 'utf8')));

describe('tenant filter scan of the service-role queries', () => {
    it('finds no query without an organization outside the allowlist', () => {
        const open = findings.filter((finding) => !(finding.key in ALLOWED));
        expect(open.map((f) => `${f.file}:${f.line} ${f.target} :: ${f.snippet}`)).toEqual([]);
    });

    it('keeps no allowlist entry that no longer matches a call', () => {
        const seen = new Set(findings.map((finding) => finding.key));
        expect(Object.keys(ALLOWED).filter((key) => !seen.has(key))).toEqual([]);
    });

    it('states a reason for every allowlist entry', () => {
        expect(Object.entries(ALLOWED).filter(([, reason]) => reason.trim().length < 15)).toEqual([]);
    });

    it('catches a query that forgets the organization', () => {
        const source = `import { createAdminClient } from '@/lib/supabase/admin';
            async function load(id: string) {
                const supabase = createAdminClient();
                const { data } = await supabase.from('leads').select('*').eq('id', id).single();
                return data;
            }`;
        expect(scanSource('x.ts', source).map((f) => f.target)).toEqual(['leads']);
    });

    it('accepts a query that filters by organization, and an insert whose payload carries it', () => {
        const source = `import { createAdminClient } from '@/lib/supabase/admin';
            async function save(organizationId: string, id: string) {
                const supabase = createAdminClient();
                const payload = { id, organization_id: organizationId };
                await supabase.from('leads').insert([payload]);
                return supabase.from('leads').select('*').eq('organization_id', organizationId).eq('id', id);
            }`;
        expect(scanSource('x.ts', source)).toEqual([]);
    });

    it('ignores storage buckets and files without the service-role client', () => {
        const source = `import { createAdminClient } from '@/lib/supabase/admin';
            const a = createAdminClient(); const b = a.storage.from('documents').createSignedUrl(path, 60);`;
        expect(scanSource('x.ts', source)).toEqual([]);
        expect(scanSource('y.ts', `supabase.from('leads').select('*')`)).toEqual([]);
    });
});
