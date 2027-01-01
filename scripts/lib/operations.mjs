// Operator tools for the scheduled jobs and the two-step sign-in rescue.
// Pure functions over a Supabase service-role client, testable with a fake.

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// Same values as src/config/operations.ts (a test keeps the two in step).
export const CRON_JOBS = {
    'lead-inactivity': { everyHours: 24, maxSeconds: 120 },
    'appointment-reminders': { everyHours: 24, maxSeconds: 120 },
    'monthly-pix-issuance': { everyHours: 24, maxSeconds: 120 },
    'professional-payouts': { everyHours: 24, maxSeconds: 120 },
    'agenda-alerts': { everyHours: 24, maxSeconds: 60 },
};
export const STALE_FACTOR = 1.5;
export const FAILURE_DAYS = 7;

function fail(message) {
    throw new Error(message);
}

/** The last run of each job and the runs that did not end ok in the last 7 days. */
export async function opsStatus(db, now = Date.now()) {
    const jobs = [];
    for (const [job, { everyHours }] of Object.entries(CRON_JOBS)) {
        const { data, error } = await db.from('cron_runs').select('job,status,started_at,finished_at,error').eq('job', job).order('started_at', { ascending: false }).limit(1);
        if (error) fail('Não foi possível ler o registro das tarefas.');
        const lastRun = (data ?? [])[0] ?? null;
        const stale = !lastRun || now - Date.parse(lastRun.started_at) > everyHours * STALE_FACTOR * 3_600_000;
        jobs.push({ job, lastRun, stale });
    }
    const since = new Date(now - FAILURE_DAYS * 86_400_000).toISOString();
    const { data: failures, error } = await db.from('cron_runs').select('job,status,started_at,error').neq('status', 'ok').gt('started_at', since).order('started_at', { ascending: false }).limit(50);
    if (error) fail('Não foi possível ler o registro das tarefas.');
    return { jobs, failures: failures ?? [] };
}

/**
 * Removes the two-step enrollment and the recovery codes of one person (lost phone and codes).
 * The person signs in with the password again and, if the clinic requires it, enrolls again.
 */
export async function resetMfa(db, { email }) {
    const clean = typeof email === 'string' ? email.trim().toLowerCase() : '';
    if (!EMAIL.test(clean)) fail('Informe um e-mail válido.');
    const { data: rows } = await db.from('profiles').select('id,organization_id').ilike('email', clean.replace(/[\\%_]/g, (c) => '\\' + c)).limit(2);
    if (!rows || rows.length !== 1) fail('Não há uma pessoa única com este e-mail.');
    const person = rows[0];
    const [secret, codes] = await Promise.all([
        db.from('user_mfa').delete().eq('user_id', person.id),
        db.from('mfa_recovery_codes').delete().eq('user_id', person.id),
    ]);
    if (secret.error || codes.error) fail('Não foi possível remover a verificação desta pessoa.');
    await db.from('organization_events').insert({ organization_id: person.organization_id, kind: 'mfa_reset', detail: { user_id: person.id } });
    return { userId: person.id, organizationId: person.organization_id };
}

/** Stops the clinic from requiring the second step (rescue; turning it on is done by the clinic's administrator). */
export async function makeMfaOptional(db, { organizationId }) {
    if (typeof organizationId !== 'string' || !UUID.test(organizationId)) fail('Organização inválida.');
    const { data, error } = await db.from('organizations').update({ require_mfa: false, updated_at: new Date().toISOString() }).eq('id', organizationId).select('id,name').maybeSingle();
    if (error || !data) fail('Organização não encontrada.');
    await db.from('organization_events').insert({ organization_id: organizationId, kind: 'mfa_optional', detail: {} });
    return data;
}
