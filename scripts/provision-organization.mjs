#!/usr/bin/env node
// Operator tool: companies, first administrators and new password links.
//
//   node scripts/provision-organization.mjs list
//   node scripts/provision-organization.mjs create --name "Clínica Exemplo" --admin-email admin@exemplo.com.br --yes
//   node scripts/provision-organization.mjs invite --org <id> --admin-email admin@exemplo.com.br --yes
//   node scripts/provision-organization.mjs reset-link --email pessoa@exemplo.com.br --yes
//   node scripts/provision-organization.mjs suspend --org <id> [--reason "texto"] --yes
//   node scripts/provision-organization.mjs resume --org <id> --yes
//   node scripts/provision-organization.mjs plans
//   node scripts/provision-organization.mjs plan-save --code basico --name "Básico" [--users 5] [--whatsapp 1000] [--ai 200] [--inactive] --yes
//   node scripts/provision-organization.mjs set-plan --org <id> --plan basico [--period-ends 2027-02-28] --yes
//   node scripts/provision-organization.mjs start-trial --org <id> --plan basico --days 14 --yes
//   node scripts/provision-organization.mjs cancel --org <id> [--reason "texto"] --yes
//   node scripts/provision-organization.mjs usage --org <id>
//   node scripts/provision-organization.mjs export --org <id> --out ./exportacao-clinica [--no-files] --yes
//   node scripts/provision-organization.mjs ops-status
//   node scripts/provision-organization.mjs mfa-reset --email pessoa@exemplo.com.br --yes
//   node scripts/provision-organization.mjs mfa-optional --org <id> --yes
//
// A missing limit means unlimited. Cancel and export never delete data.
//
// Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the shell
// (never in the repository). Every write asks for --yes and names the target
// project first. Keys are never printed.
import { createClient } from '@supabase/supabase-js';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import {
    cancelSubscription, exportOrganization, listPlans, savePlan, setPlan, startTrial, usageReport,
} from './lib/billing.mjs';
import { makeMfaOptional, opsStatus, resetMfa } from './lib/operations.mjs';
import {
    createOrganization, inviteAdministrator, issuePasswordLink, listOrganizations, setOrganizationStatus,
} from './lib/provisioning.mjs';

function parse(argv) {
    const [command, ...rest] = argv;
    const flags = {};
    for (let i = 0; i < rest.length; i++) {
        const key = rest[i];
        if (!key.startsWith('--')) continue;
        const name = key.slice(2);
        const next = rest[i + 1];
        if (next === undefined || next.startsWith('--')) flags[name] = true;
        else { flags[name] = next; i++; }
    }
    return { command, flags };
}

const { command, flags } = parse(process.argv.slice(2));
const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
const siteUrl = String(flags['site-url'] || process.env.NEXT_PUBLIC_SITE_URL || '').replace(/\/+$/, '');
const WRITES = new Set(['create', 'invite', 'reset-link', 'suspend', 'resume', 'plan-save', 'set-plan', 'start-trial', 'cancel', 'export', 'mfa-reset', 'mfa-optional']);
const READS = ['list', 'plans', 'usage', 'ops-status'];

if (!command || ![...READS, ...WRITES].includes(command)) {
    console.error('Uso: list | create | invite | reset-link | suspend | resume | plans | plan-save | set-plan | start-trial | cancel | usage | export | ops-status | mfa-reset | mfa-optional (veja o cabeçalho do arquivo).');
    process.exit(2);
}
if (!url || !key) {
    console.error('Defina NEXT_PUBLIC_SUPABASE_URL e SUPABASE_SERVICE_ROLE_KEY no terminal antes de rodar.');
    process.exit(2);
}
const host = new URL(url).host;
if (WRITES.has(command) && flags.yes !== true) {
    console.error(`Isto grava em ${host}. Rode de novo com --yes para confirmar.`);
    process.exit(2);
}
if (WRITES.has(command) && !siteUrl && ['create', 'invite', 'reset-link'].includes(command)) {
    console.error('Informe o endereço do sistema com --site-url https://... (ou NEXT_PUBLIC_SITE_URL) para montar o link.');
    process.exit(2);
}

const db = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });
console.error(`Projeto: ${host}`);

try {
    if (command === 'list') {
        for (const org of await listOrganizations(db)) console.log(`${org.id}  ${org.status.padEnd(9)} ${org.name}`);
    } else if (command === 'create') {
        const result = await createOrganization(db, { name: flags.name, adminEmail: flags['admin-email'] });
        console.log(`Organização criada: ${result.organizationId}`);
        console.log(`Link de convite do administrador (vale ${7} dias):\n${siteUrl}/login?invite_token=${result.invitationId}`);
    } else if (command === 'invite') {
        const result = await inviteAdministrator(db, { organizationId: flags.org, adminEmail: flags['admin-email'] });
        console.log(`Link de convite do administrador (vale ${7} dias):\n${siteUrl}/login?invite_token=${result.invitationId}`);
    } else if (command === 'reset-link') {
        const result = await issuePasswordLink(db, { email: flags.email });
        console.log(`Link de nova senha (vale 24 horas, uso único):\n${siteUrl}/redefinir-senha/${result.token}`);
    } else if (command === 'suspend' || command === 'resume') {
        const org = await setOrganizationStatus(db, { organizationId: flags.org, suspended: command === 'suspend', reason: flags.reason });
        console.log(`${org.name}: ${org.status}`);
    } else if (command === 'plans') {
        const show = (value) => (value === null ? 'ilimitado' : value);
        for (const plan of await listPlans(db)) console.log(`${plan.code.padEnd(16)} ${plan.active ? 'ativo  ' : 'inativo'} pessoas ${show(plan.max_users)} | WhatsApp ${show(plan.max_whatsapp_messages)} | IA ${show(plan.max_ai_calls)}  ${plan.name}`);
    } else if (command === 'plan-save') {
        const plan = await savePlan(db, { code: flags.code, name: flags.name, users: flags.users, whatsapp: flags.whatsapp, ai: flags.ai, active: flags.inactive !== true });
        console.log(`Plano salvo: ${plan.code}`);
    } else if (command === 'set-plan') {
        const result = await setPlan(db, { organizationId: flags.org, planCode: flags.plan, periodEnds: flags['period-ends'] });
        console.log(`Plano ${result.plan}: ativo${result.periodEndsAt ? ` até ${result.periodEndsAt}` : ''}`);
    } else if (command === 'start-trial') {
        const result = await startTrial(db, { organizationId: flags.org, planCode: flags.plan, days: flags.days });
        console.log(`Teste do plano ${result.plan} até ${result.trialEndsAt}`);
    } else if (command === 'cancel') {
        await cancelSubscription(db, { organizationId: flags.org, reason: flags.reason });
        console.log('Assinatura encerrada. Nenhum dado foi apagado.');
    } else if (command === 'usage') {
        console.log(JSON.stringify(await usageReport(db, { organizationId: flags.org }), null, 2));
    } else if (command === 'ops-status') {
        const report = await opsStatus(db);
        for (const { job, lastRun, stale } of report.jobs) {
            console.log(`${job.padEnd(24)} ${lastRun ? `${lastRun.status.padEnd(8)} ${lastRun.started_at}` : 'nunca rodou'}${stale ? '  ATRASADA' : ''}`);
        }
        console.log(report.failures.length ? `\nSem sucesso completo nos últimos 7 dias (${report.failures.length}):` : '\nNenhuma falha nos últimos 7 dias.');
        for (const run of report.failures) console.log(`${run.started_at}  ${run.job.padEnd(24)} ${run.status.padEnd(8)} ${run.error ?? ''}`);
    } else if (command === 'mfa-reset') {
        await resetMfa(db, { email: flags.email });
        console.log('Verificação em duas etapas removida desta pessoa. Ela entra só com a senha e ativa de novo.');
    } else if (command === 'mfa-optional') {
        const org = await makeMfaOptional(db, { organizationId: flags.org });
        console.log(`${org.name}: a verificação em duas etapas deixou de ser obrigatória.`);
    } else if (command === 'export') {
        if (typeof flags.out !== 'string') throw new Error('Informe a pasta de destino com --out <pasta>.');
        const directory = resolve(flags.out);
        const manifest = await exportOrganization(db, {
            organizationId: flags.org, directory, includeFiles: flags['no-files'] !== true,
            files: {
                ensureDir: (path) => mkdir(path, { recursive: true }),
                writeText: (path, text) => writeFile(path, text, 'utf8'),
                writeBytes: async (path, bytes) => { await mkdir(dirname(path), { recursive: true }); await writeFile(path, bytes); },
            },
        });
        console.log(`Exportado em ${directory}: ${Object.keys(manifest.tables).length} tabelas, ${Object.values(manifest.tables).reduce((sum, count) => sum + count, 0)} linhas. Os arquivos têm dados de pacientes: guarde e entregue por canal seguro.`);
        if (manifest.files) {
            console.log(`Arquivos: ${manifest.files.count} (${manifest.files.totalBytes} bytes) em ${directory}/files, lista com tamanho e SHA-256 em files.json.`);
            if (manifest.files.referencedMissing.length) console.log(`ATENÇÃO: ${manifest.files.referencedMissing.length} arquivo(s) citado(s) nas tabelas não foram achados no armazenamento (veja manifest.json).`);
            if (manifest.files.unavailableBuckets.length) console.log(`Buckets inexistentes neste projeto: ${manifest.files.unavailableBuckets.join(', ')}.`);
        } else console.log('Arquivos do armazenamento NÃO incluídos (--no-files): copie-os à parte.');
    }
} catch (error) {
    console.error(error instanceof Error ? error.message : 'Falha inesperada.');
    process.exit(1);
}
