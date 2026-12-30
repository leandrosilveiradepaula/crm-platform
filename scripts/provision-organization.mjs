#!/usr/bin/env node
// Operator tool: companies, first administrators and new password links.
//
//   node scripts/provision-organization.mjs list
//   node scripts/provision-organization.mjs create --name "Clínica Exemplo" --admin-email admin@exemplo.com.br --yes
//   node scripts/provision-organization.mjs invite --org <id> --admin-email admin@exemplo.com.br --yes
//   node scripts/provision-organization.mjs reset-link --email pessoa@exemplo.com.br --yes
//   node scripts/provision-organization.mjs suspend --org <id> [--reason "texto"] --yes
//   node scripts/provision-organization.mjs resume --org <id> --yes
//
// Needs NEXT_PUBLIC_SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in the shell
// (never in the repository). Every write asks for --yes and names the target
// project first. Keys are never printed.
import { createClient } from '@supabase/supabase-js';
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
const WRITES = new Set(['create', 'invite', 'reset-link', 'suspend', 'resume']);

if (!command || !['list', ...WRITES].includes(command)) {
    console.error('Uso: list | create | invite | reset-link | suspend | resume (veja o cabeçalho do arquivo).');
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
    }
} catch (error) {
    console.error(error instanceof Error ? error.message : 'Falha inesperada.');
    process.exit(1);
}
