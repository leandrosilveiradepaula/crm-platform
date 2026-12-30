// Operator tools for plans, trials, cancellation, usage and the export of one
// company. Pure functions over a Supabase service-role client (and an injected
// file writer for the export), so they can be tested with fakes. No payment
// gateway and no price here: billing is recorded by the operator.

export const TRIAL_DAYS = { min: 1, max: 90 };
const PLAN_CODE = /^[a-z0-9][a-z0-9_-]{1,39}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const PAGE = 500;

function fail(message) {
    throw new Error(message);
}

const requireOrganization = (value) => (typeof value === 'string' && UUID.test(value) ? value : fail('Organização inválida.'));

/** Whole number >= min, or null for "unlimited" (absent, empty or the word "ilimitado"). */
export function limitValue(value, name, min) {
    if (value === undefined || value === null || value === '' || value === 'ilimitado' || value === 'unlimited') return null;
    if (value === true) fail(`Informe um número para ${name} (ou "ilimitado").`);
    const number = Number(value);
    if (!Number.isInteger(number) || number < min) fail(`${name}: informe um número inteiro a partir de ${min} (ou "ilimitado").`);
    return number;
}

async function logEvent(db, organizationId, kind, detail = {}) {
    await db.from('organization_events').insert({ organization_id: organizationId, kind, detail });
}

async function existingOrganization(db, organizationId) {
    const { data } = await db.from('organizations').select('id,name').eq('id', organizationId).maybeSingle();
    return data ?? fail('Organização não encontrada.');
}

async function activePlan(db, code) {
    if (typeof code !== 'string' || !PLAN_CODE.test(code)) fail('Código de plano inválido (letras minúsculas, números, - e _).');
    const { data } = await db.from('plans').select('code,name,active').eq('code', code).maybeSingle();
    if (!data) fail('Plano não encontrado. Crie com plan-save.');
    if (data.active === false) fail('Este plano está desativado.');
    return data;
}

/** Creates or updates a plan. A missing limit means unlimited. */
export async function savePlan(db, { code, name, users, whatsapp, ai, active = true, now = Date.now() }) {
    if (typeof code !== 'string' || !PLAN_CODE.test(code)) fail('Código de plano inválido (letras minúsculas, números, - e _).');
    const cleanName = typeof name === 'string' ? name.trim().replace(/\s+/g, ' ') : '';
    if (cleanName.length < 2 || cleanName.length > 80) fail('Informe o nome do plano (2 a 80 caracteres).');
    const row = {
        code, name: cleanName, max_users: limitValue(users, 'pessoas', 1), max_whatsapp_messages: limitValue(whatsapp, 'mensagens de WhatsApp', 0),
        max_ai_calls: limitValue(ai, 'usos de IA', 0), active: active !== false, updated_at: new Date(now).toISOString(),
    };
    const { error } = await db.from('plans').upsert(row, { onConflict: 'code' });
    if (error) fail('Não foi possível salvar o plano.');
    return row;
}

export async function listPlans(db) {
    const { data, error } = await db.from('plans').select('code,name,max_users,max_whatsapp_messages,max_ai_calls,active').order('code');
    if (error) fail('Não foi possível listar os planos.');
    return data ?? [];
}

async function writeSubscription(db, organizationId, patch, now) {
    const stamp = new Date(now).toISOString();
    const { data: current } = await db.from('organization_subscriptions').select('organization_id').eq('organization_id', organizationId).maybeSingle();
    const { error } = current
        ? await db.from('organization_subscriptions').update({ ...patch, updated_at: stamp }).eq('organization_id', organizationId)
        : await db.from('organization_subscriptions').insert({ organization_id: organizationId, created_at: stamp, updated_at: stamp, ...patch });
    if (error) fail('Não foi possível gravar a assinatura.');
}

/** Puts the company on a plan as an active subscription (also takes it out of a trial or a cancellation). */
export async function setPlan(db, { organizationId, planCode, periodEnds, now = Date.now() }) {
    const id = requireOrganization(organizationId);
    await existingOrganization(db, id);
    const plan = await activePlan(db, planCode);
    let periodEndsAt = null;
    if (periodEnds !== undefined && periodEnds !== true) {
        if (!/^\d{4}-\d{2}-\d{2}$/.test(String(periodEnds)) || Number.isNaN(Date.parse(`${periodEnds}T23:59:59-03:00`))) fail('Informe o fim do período como AAAA-MM-DD.');
        periodEndsAt = new Date(`${periodEnds}T23:59:59-03:00`).toISOString();
    }
    await writeSubscription(db, id, { plan_code: plan.code, status: 'active', trial_ends_at: null, current_period_ends_at: periodEndsAt, canceled_at: null, cancel_reason: null }, now);
    await logEvent(db, id, 'plan_set', { plan: plan.code, periodEndsAt });
    return { plan: plan.code, status: 'active', periodEndsAt };
}

/** Starts a trial of `days` days on a plan. */
export async function startTrial(db, { organizationId, planCode, days, now = Date.now() }) {
    const id = requireOrganization(organizationId);
    await existingOrganization(db, id);
    const plan = await activePlan(db, planCode);
    const count = Number(days);
    if (!Number.isInteger(count) || count < TRIAL_DAYS.min || count > TRIAL_DAYS.max) fail(`Informe os dias de teste (${TRIAL_DAYS.min} a ${TRIAL_DAYS.max}).`);
    const trialEndsAt = new Date(now + count * 86_400_000).toISOString();
    await writeSubscription(db, id, { plan_code: plan.code, status: 'trial', trial_ends_at: trialEndsAt, current_period_ends_at: null, canceled_at: null, cancel_reason: null }, now);
    await logEvent(db, id, 'trial_started', { plan: plan.code, days: count, trialEndsAt });
    return { plan: plan.code, status: 'trial', trialEndsAt };
}

/** Cancels the subscription. Nothing is deleted: data stays until the owner asks for erasure. */
export async function cancelSubscription(db, { organizationId, reason, now = Date.now() }) {
    const id = requireOrganization(organizationId);
    await existingOrganization(db, id);
    const { data: current } = await db.from('organization_subscriptions').select('organization_id,status').eq('organization_id', id).maybeSingle();
    if (!current) fail('Esta organização não tem assinatura. Defina um plano antes (set-plan ou start-trial).');
    if (current.status === 'canceled') fail('A assinatura já está encerrada.');
    const why = typeof reason === 'string' ? reason.trim().slice(0, 300) || null : null;
    await writeSubscription(db, id, { status: 'canceled', canceled_at: new Date(now).toISOString(), cancel_reason: why }, now);
    await logEvent(db, id, 'canceled', { reason: why });
    return { status: 'canceled' };
}

/** First day of the current month in America/Sao_Paulo (UTC-3), as AAAA-MM-01. */
export function usagePeriod(now = Date.now()) {
    const local = new Date(now - 3 * 3_600_000);
    return `${local.getUTCFullYear()}-${String(local.getUTCMonth() + 1).padStart(2, '0')}-01`;
}

/** Plan, limits and this month's use of one company. */
export async function usageReport(db, { organizationId, now = Date.now() }) {
    const id = requireOrganization(organizationId);
    const org = await existingOrganization(db, id);
    const { data: sub } = await db.from('organization_subscriptions').select('plan_code,status,trial_ends_at,current_period_ends_at,canceled_at').eq('organization_id', id).maybeSingle();
    const { data: plan } = sub ? await db.from('plans').select('code,name,max_users,max_whatsapp_messages,max_ai_calls').eq('code', sub.plan_code).maybeSingle() : { data: null };
    const { data: used } = await db.from('organization_usage').select('metric,used').eq('organization_id', id).eq('period', usagePeriod(now));
    const { data: people } = await db.from('profiles').select('id').eq('organization_id', id).eq('status', 'active');
    const { data: invites } = await db.from('invitations').select('id').eq('organization_id', id).eq('status', 'pending').gt('expires_at', new Date(now).toISOString());
    const byMetric = Object.fromEntries((used ?? []).map((row) => [row.metric, row.used]));
    return {
        organization: org.name, subscription: sub ?? null, plan: plan ?? null, period: usagePeriod(now),
        users: (people ?? []).length, pendingInvitations: (invites ?? []).length,
        whatsappMessages: byMetric.whatsapp_messages ?? 0, aiCalls: byMetric.ai_calls ?? 0,
    };
}

/**
 * Writes one JSON file per table with the rows of one company, plus
 * organization.json and manifest.json. The database decides which tables and
 * columns are exportable (export_catalog leaves out secrets and platform
 * tables). `files` is `{ ensureDir(path), writeText(path, text) }`.
 */
export async function exportOrganization(db, { organizationId, directory, files, now = Date.now() }) {
    const id = requireOrganization(organizationId);
    const { data: org } = await db.from('organizations').select('id,name,status,created_at').eq('id', id).maybeSingle();
    if (!org) fail('Organização não encontrada.');
    const { data: catalog, error } = await db.rpc('export_catalog');
    if (error || !Array.isArray(catalog)) fail('Não foi possível ler o catálogo de exportação.');
    await files.ensureDir(directory);
    const manifest = { exportedAt: new Date(now).toISOString(), organizationId: id, organizationName: org.name, tables: {}, omittedColumns: {} };
    for (const entry of catalog) {
        const rows = [];
        for (let offset = 0; ; offset += PAGE) {
            const { data, error: pageError } = await db.rpc('export_table_page', { p_organization_id: id, p_table: entry.table_name, p_offset: offset, p_limit: PAGE });
            if (pageError || !Array.isArray(data)) fail(`Falha ao exportar a tabela ${entry.table_name}.`);
            rows.push(...data);
            if (data.length < PAGE) break;
        }
        if (rows.length === 0) continue;
        await files.writeText(`${directory}/${entry.table_name}.json`, JSON.stringify(rows, null, 2));
        manifest.tables[entry.table_name] = rows.length;
        if (entry.omitted?.length) manifest.omittedColumns[entry.table_name] = entry.omitted;
    }
    await files.writeText(`${directory}/organization.json`, JSON.stringify(org, null, 2));
    await files.writeText(`${directory}/manifest.json`, JSON.stringify(manifest, null, 2));
    await logEvent(db, id, 'exported', { tables: Object.keys(manifest.tables).length, rows: Object.values(manifest.tables).reduce((sum, count) => sum + count, 0) });
    return manifest;
}
