import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * The service-role client ignores row-level security, so a read, update or delete on a tenant table must name the
 * organization. This guard scans every `.from('table')` chain in src and fails on a new one that does not, unless
 * it is listed here with the reason it is safe. Inserts are not scanned: their payload carries the organization.
 */
const ALLOWED: Record<string, { count: number; why: string }> = {
    'src/app/(dashboard)/pipeline/proposals/editor/actions.ts|profiles': { count: 1, why: 'owner of a deal that was just read for the organization' },
    'src/app/actions/theme-actions.ts|profiles': { count: 2, why: "the signed-in user's own row, by id" },
    'src/services/AuthGuardService.ts|auth_attempts': { count: 2, why: 'platform counters keyed by a hash of the e-mail or address; purge of expired rows' },
    'src/services/OrganizationService.ts|organizations': { count: 1, why: 'the company row itself, by id' },
    'src/services/PasswordResetService.ts|password_reset_tokens': { count: 1, why: 'public reset link: the token hash names one row, which carries its own organization' },
    'src/services/AgendaAlertService.ts|web_push_keys': { count: 1, why: 'one global VAPID key pair' },
    'src/services/AgendaAlertService.ts|push_subscriptions': { count: 2, why: 'by the id of a subscription already read for the organization' },
    'src/services/ChannelConnectionService.ts|channel_connections': { count: 1, why: 'webhook lookup by the provider account id, unique across organizations' },
    'src/services/DealService.ts|profiles': { count: 4, why: "role of the signed-in user, by id" },
    'src/services/PatientSurveyService.ts|patient_surveys': { count: 1, why: 'public page reached by the secret survey token' },
    'src/services/SchedulingService.ts|appointment_series': { count: 1, why: 'daily job that extends every organization; each row is handled with its own organization_id' },
    'src/services/TeamService.ts|profiles': { count: 1, why: 'an e-mail has one access in the whole system, so it is checked everywhere' },
    'src/services/UserService.ts|invitations': { count: 3, why: 'the invitation id is the secret of the invitation link (check, use up, give back)' },
};

function files(dir: string): string[] {
    return readdirSync(dir).flatMap((name) => {
        const path = join(dir, name);
        if (statSync(path).isDirectory()) return files(path);
        return /\.(ts|tsx)$/.test(name) ? [path] : [];
    });
}

function chainAt(source: string, from: number, afterFrom: number): string {
    let depth = 0;
    let end = Math.min(source.length, from + 2500);
    for (let index = afterFrom; index < end; index++) {
        const char = source[index];
        if ('([{'.includes(char)) depth++;
        else if (')]}'.includes(char)) { depth--; if (depth < 0) { end = index; break; } }
        else if (char === ';' && depth === 0) { end = index; break; }
    }
    return source.slice(from, end);
}

describe('organization filters', () => {
    it('every unscoped read, update or delete is listed with its reason', () => {
        const found: Record<string, number> = {};
        for (const file of files(join(process.cwd(), 'src'))) {
            const source = readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
            const path = relative(process.cwd(), file).replace(/\\/g, '/');
            for (const match of source.matchAll(/\.from\('([a-z_.]+)'\)/g)) {
                const chain = chainAt(source, match.index!, match.index! + match[0].length);
                if (chain.includes('organization_id') || /\.(insert|upsert)\(/.test(chain)) continue;
                if (/\.(upload|createSignedUrl|createSignedUploadUrl|uploadToSignedUrl|info)\(/.test(chain)) continue; // storage buckets
                const key = `${path}|${match[1]}`;
                found[key] = (found[key] ?? 0) + 1;
            }
        }
        const unexpected = Object.entries(found).filter(([key, count]) => (ALLOWED[key]?.count ?? 0) < count);
        expect(unexpected, 'a query on a tenant table without organization_id').toEqual([]);
        const stale = Object.keys(ALLOWED).filter((key) => (found[key] ?? 0) === 0);
        expect(stale, 'allow-list entries that no longer match anything').toEqual([]);
    });

    it('no server action takes the organization from its caller', () => {
        const offenders: string[] = [];
        for (const file of files(join(process.cwd(), 'src/app'))) {
            const source = readFileSync(file, 'utf8');
            if (!/^\s*['"]use server['"]/m.test(source)) continue;
            for (const match of source.matchAll(/export async function \w+\(([^)]*)\)/g)) {
                if (/organization(Id)?\s*[:,)?]/.test(match[1])) offenders.push(`${relative(process.cwd(), file)}: ${match[0].slice(0, 80)}`);
            }
        }
        expect(offenders).toEqual([]);
    });
});
