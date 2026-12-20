#!/usr/bin/env node
/** Real local Supabase Auth accounts + existing QA SQL fixtures.
 * Never use this against a hosted Supabase project.
 */
import { createClient } from '@supabase/supabase-js';
import { randomBytes } from 'node:crypto';
import { appendFile, mkdtemp, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { QA_ACCOUNTS } from '../provision-qa-auth.mjs';

const env = process.env;
if (env.NEXT_PUBLIC_SUPABASE_URL !== 'http://127.0.0.1:54321' ||
    env.CRM_E2E_BASE_URL !== 'http://127.0.0.1:3000' ||
    !env.SUPABASE_SERVICE_ROLE_KEY || !env.GITHUB_ENV || !env.RUNNER_TEMP ||
    env.CRM_E2E_BACKEND_ISOLATED !== 'true') {
    throw new Error('LOCAL_QA_UNSAFE_TARGET');
}
const admin = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
});
function assert(result, code) {
    if (result.error) throw new Error(code);
    return result.data;
}
// The SQL bootstrap commits before PostgREST has necessarily refreshed its
// schema cache. Retry only known cache-not-ready responses; all other errors
// are fail-closed and never retried. This is strictly localhost QA.
async function readReadyTenants() {
    for (let attempt = 0; attempt < 30; attempt++) {
        const response = await admin.from('app_settings')
            .select('organization_id,key,value').eq('key', 'organization');
        if (!response.error) return response.data;
        const code = response.error.code || 'UNKNOWN';
        if (!['PGRST205', 'PGRST002', 'PGRST202'].includes(code)) {
            throw new Error('LOCAL_QA_TENANT_QUERY_FAILED:' +
                (/^[A-Z0-9]{3,12}$/.test(code) ? code : 'UNKNOWN'));
        }
        await new Promise(resolve => setTimeout(resolve, 500));
    }
    throw new Error('LOCAL_QA_POSTGREST_SCHEMA_NOT_READY');
}
const fixtures = await readReadyTenants();
if (fixtures.length !== 2 ||
    new Set(fixtures.map(x => x.organization_id)).size !== 2) {
    throw new Error('LOCAL_QA_FIXTURE_TENANT_COUNT');
}
const tenant = {};
for (const row of fixtures) {
    if (row.value?.name === 'Empresa QA Fictícia') tenant.primary = row.organization_id;
    else if (row.value?.name === 'Empresa Controle QA') tenant.isolated = row.organization_id;
    else throw new Error('LOCAL_QA_UNKNOWN_TENANT');
}
if (!tenant.primary || !tenant.isolated) throw new Error('LOCAL_QA_TENANT_NAMING');
assert(await admin.from('app_settings').upsert([{organization_id:tenant.primary,key:'workspace',value:{layout:'care'}},{organization_id:tenant.primary,key:'lead_funnel',value:{preset:'psychology_clinic'}}],{onConflict:'organization_id,key'}), 'LOCAL_CLINIC_SETTINGS_FAILED');
const old = assert(await admin.auth.admin.listUsers({ page: 1, perPage: 1000 }), 'LOCAL_QA_AUTH_LIST_FAILED');
if (old.users.length !== 0) throw new Error('LOCAL_QA_AUTH_MUST_BE_PRISTINE');

const users = new Map();
const credentials = [];
for (const account of QA_ACCOUNTS) {
    const password = randomBytes(32).toString('base64url') + 'Q9!';
    const created = assert(await admin.auth.admin.createUser({
        email: account.email, password, email_confirm: true,
        app_metadata: { crm_b4_qa_fixture: true },
    }), 'LOCAL_QA_AUTH_CREATE_FAILED');
    if (!created.user?.id) throw new Error('LOCAL_QA_NO_USER_ID');
    users.set(account.email, created.user.id);
    // The on_auth_user_created trigger (ported from the origin database)
    // already created a bare profile; complete it like the invite signup does.
    assert(await admin.from('profiles').upsert({
        id: created.user.id,
        organization_id: tenant[account.tenant],
        email: account.email,
        full_name: account.name,
        role: account.role,
        roles: account.roles,
        status: 'active',
        quarterly_goals: {},
        commission_rules: {},
    }), 'LOCAL_QA_PROFILE_CREATE_FAILED');
    credentials.push({ email: account.email, password, routes: account.routes });
}
for (const [table, key, value, owner, tenantKey] of [
    ['deals','title','Oportunidade Fictícia Servidores','qa-admin@example.invalid','primary'],
    ['deals','title','Oportunidade Fictícia Licenças','qa-sales@example.invalid','primary'],
    ['deals','title','Oportunidade Controle Isolamento','qa-isolation@example.invalid','isolated'],
    ['scenarios','name','Cenário Fictício','qa-admin@example.invalid','primary'],
]) {
    const field = table === 'deals' ? 'owner_id' : 'user_id';
    const result = await admin.from(table).update({ [field]: users.get(owner) })
        .eq(key, value).eq('organization_id', tenant[tenantKey]).select('id');
    if (result.error) {
        // Print only an allowlisted table name and SQL/PostgREST code, never
        // record contents, credentials or raw error messages.
        const allowed = new Set(['deals', 'scenarios']);
        const safeTable = allowed.has(table) ? table : 'unexpected';
        const code = /^[A-Z0-9]{3,8}$/.test(result.error.code || '') ? result.error.code : 'UNKNOWN';
        throw new Error('LOCAL_QA_ASSIGN_OWNER_FAILED:' + safeTable + ':' + code);
    }
    if (table === 'scenarios' && result.data?.length === 0) {
        // Migrated platform schema: scenarios.user_id is NOT NULL, so the SQL
        // fixture cannot pre-create it; create it here with its synthetic owner.
        const created = await admin.from('scenarios').insert({
            organization_id: tenant[tenantKey], name: value, user_id: users.get(owner),
            year: new Date().getFullYear(), revenue_goal: 100000,
        }).select('id');
        if (created.error || created.data?.length !== 1) throw new Error('LOCAL_QA_ASSIGN_OWNER_FAILED:scenarios:INSERT');
        continue;
    }
    if (result.data?.length !== 1) throw new Error('LOCAL_QA_OWNER_FIXTURE_MISSING:' + table);
}
const dir = await mkdtemp(join(env.RUNNER_TEMP, 'crm-b4-local-accounts-'));
const path = join(dir, 'accounts.json');
await writeFile(path, JSON.stringify(credentials), { mode: 0o600, flag: 'wx' });
await appendFile(env.GITHUB_ENV, 'CRM_E2E_ACCOUNTS_FILE=' + path + '\n');
process.stdout.write('CRM_B4_LOCAL_AUTH=READY; accounts=' + users.size + '; tenants=2; passwords=redacted\n');
