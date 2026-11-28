import { appendFile } from 'node:fs/promises';
import { basename } from 'node:path';

/**
 * CRM Platform staging lane — fail-closed target check, run BEFORE any
 * migration, fixture or Auth call touches the hosted QA project.
 *
 * Every value comes from GitHub repository variables/secrets. The project ref
 * is the only identity the owner approves; the database URL, the API URL and
 * the service key must all point at that same project. Nothing is printed
 * except stable error codes and the (non-secret) approved project ref.
 */
const REF = /^[a-z0-9]{20}$/;

export function parseRefList(value) {
    return String(value || '').split(/[\s,]+/).map((item) => item.trim()).filter(Boolean);
}

export function checkStagingTarget(env) {
    const ref = env.CRM_STAGING_SUPABASE_PROJECT_REF || '';
    if (!REF.test(ref)) throw Error('STAGING_PROJECT_REF_NOT_CONFIGURED');
    const forbidden = parseRefList(env.CRM_FORBIDDEN_SUPABASE_PROJECT_REFS);
    if (forbidden.some((item) => !REF.test(item))) throw Error('STAGING_FORBIDDEN_REF_LIST_INVALID');
    if (forbidden.includes(ref)) throw Error('STAGING_PROJECT_REF_IS_FORBIDDEN');

    let db;
    try {
        db = new URL(env.CRM_STAGING_DB_URL || '');
    } catch {
        throw Error('STAGING_DB_URL_MISSING_OR_INVALID');
    }
    if (!['postgres:', 'postgresql:'].includes(db.protocol) || !db.password) {
        throw Error('STAGING_DB_URL_MISSING_OR_INVALID');
    }
    const user = decodeURIComponent(db.username);
    const direct = db.hostname === 'db.' + ref + '.supabase.co' && user === 'postgres';
    // Supavisor session mode (IPv4, port 5432). Transaction mode (6543) cannot
    // run migrations safely and is refused.
    const pooler = /^[a-z0-9-]+\.pooler\.supabase\.com$/.test(db.hostname) &&
        user === 'postgres.' + ref && (db.port === '' || db.port === '5432');
    if (!direct && !pooler) throw Error('STAGING_DB_URL_NOT_THE_APPROVED_PROJECT');
    if (db.pathname !== '/postgres') throw Error('STAGING_DB_URL_NOT_THE_APPROVED_PROJECT');

    const key = env.CRM_STAGING_SUPABASE_SERVICE_ROLE_KEY || '';
    if (!['sb_secret_', 'eyJ'].some((prefix) => key.startsWith(prefix))) throw Error('STAGING_SERVICE_KEY_MISSING');
    if (key.startsWith('eyJ')) {
        // Legacy JWT service key: its payload names the project (not secret).
        let claims;
        try {
            claims = JSON.parse(Buffer.from(key.split('.')[1] || '', 'base64url').toString('utf8'));
        } catch {
            throw Error('STAGING_SERVICE_KEY_MISSING');
        }
        if (claims?.ref !== ref || claims?.role !== 'service_role') throw Error('STAGING_SERVICE_KEY_NOT_THE_APPROVED_PROJECT');
    }
    return { ref, supabaseUrl: 'https://' + ref + '.supabase.co', connection: direct ? 'direct' : 'session-pooler' };
}

if (basename(process.argv[1] || '') === 'check-staging-target.mjs') {
    (async () => {
        const result = checkStagingTarget(process.env);
        if (process.env.GITHUB_ENV) {
            await appendFile(process.env.GITHUB_ENV, 'CRM_STAGING_SUPABASE_URL=' + result.supabaseUrl + '\n');
        }
        process.stdout.write('CRM_STAGING_TARGET=APPROVED; project=' + result.ref + '; connection=' + result.connection + '\n');
    })().catch((error) => {
        const code = /^STAGING_[A-Z_]+$/.test(error?.message || '') ? error.message : 'STAGING_UNEXPECTED_ERROR';
        process.stderr.write('CRM_STAGING_TARGET=BLOCKED: ' + code + '\n');
        process.exitCode = 2;
    });
}
