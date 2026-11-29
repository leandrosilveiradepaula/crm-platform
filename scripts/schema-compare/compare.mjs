#!/usr/bin/env node
// Compara duas fotografias de estrutura geradas pelas consultas de partes/.
//
//   node scripts/schema-compare/compare.mjs <origem> <destino> [--out relatorio.md] [--strict]
//
// <origem>/<destino> podem ser um arquivo ou uma PASTA com as exportações das
// partes (partes/1_..4_*.sql), que são juntadas. Cada arquivo pode ser:
//   - o JSON do snapshot (objeto com "format": "crm-platform-schema-snapshot/1");
//   - o JSON copiado/baixado do SQL Editor do Supabase ([{"snapshot": {...}}]);
//   - o CSV baixado do SQL Editor (coluna "snapshot").
//
// Só lê os arquivos indicados. Nenhuma conexão de rede ou banco.
// --strict: sai com código 1 se houver qualquer diferença relevante.

import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

export const SECTIONS = [
  ['tables', 'Tabelas e views (RLS)'],
  ['columns', 'Colunas'],
  ['constraints', 'Constraints (PK, FK, UNIQUE, CHECK)'],
  ['indexes', 'Índices'],
  ['policies', 'Políticas RLS'],
  ['table_grants', 'Grants de tabela'],
  ['functions', 'Funções / RPC'],
  ['triggers', 'Triggers'],
  ['views', 'Definições de views'],
  ['enums', 'Tipos enum'],
  ['extensions', 'Extensões'],
];

// Tabelas que o destino reconstruiu sem migration de origem
// (ver docs/handoff/DATABASE_BASELINE.md). Aparecem primeiro no relatório.
export const RECONSTRUCTED_TABLES = [
  'automation_logs', 'automations', 'campaigns', 'deal_quotes', 'documents',
  'email_templates', 'gamification_badges', 'leads', 'omnichannel_conversations',
  'omnichannel_messages', 'organization_settings', 'price_list_templates',
  'price_lists', 'product_price_history', 'project_handovers', 'proposal_versions',
  'purchase_orders', 'user_badges', 'user_scores',
].map((t) => `public.${t}`);

function parseCsvFirstCell(text, column) {
  // CSV mínimo (RFC 4180): campos entre aspas com "" escapado.
  const rows = [];
  let row = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { field += '"'; i += 1; }
      else if (ch === '"') quoted = false;
      else field += ch;
    } else if (ch === '"') quoted = true;
    else if (ch === ',') { row.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i += 1;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += ch;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  const header = rows[0] ?? [];
  const idx = header.indexOf(column);
  if (idx < 0 || !rows[1]) throw new Error(`CSV sem coluna "${column}"`);
  return rows[1][idx];
}

export function parseSnapshot(text) {
  const trimmed = text.replace(/^﻿/, '').trim();
  let value;
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) value = JSON.parse(trimmed);
  else value = parseCsvFirstCell(trimmed, 'snapshot');
  if (typeof value === 'string') value = JSON.parse(value);
  if (Array.isArray(value)) value = value[0];
  if (value && value.snapshot !== undefined && value.format === undefined) value = value.snapshot;
  if (typeof value === 'string') value = JSON.parse(value);
  if (!value || value.format !== 'crm-platform-schema-snapshot/1') {
    throw new Error('Arquivo não é uma fotografia gerada pelas consultas de partes/');
  }
  return value;
}

// Junta exportações de partes (ou um snapshot completo) num único snapshot.
// `sections` lista as seções presentes; seções ausentes não são comparadas.
export function mergeSnapshots(parts) {
  const merged = { format: 'crm-platform-schema-snapshot/1', server_version: null, sections: [] };
  for (const part of parts) {
    merged.server_version ??= part.server_version ?? null;
    for (const [section] of SECTIONS) {
      if (part[section] === undefined) continue;
      if (merged.sections.includes(section)) throw new Error(`Seção "${section}" repetida nas exportações`);
      merged[section] = part[section];
      merged.sections.push(section);
    }
  }
  return merged;
}

export function loadSnapshot(target) {
  const files = statSync(target).isDirectory()
    ? readdirSync(target).filter((f) => /\.(json|csv)$/i.test(f)).sort().map((f) => path.join(target, f))
    : [target];
  if (!files.length) throw new Error(`Nenhum arquivo .json/.csv em ${target}`);
  // A parte 5 (código de funções) é material de revisão, não fotografia.
  const snapshots = files.filter((f) => !readFileSync(f, 'utf8').includes('crm-platform-function-sources/1'));
  if (!snapshots.length) throw new Error(`Nenhuma fotografia em ${target}`);
  return mergeSnapshots(snapshots.map((f) => {
    try { return parseSnapshot(readFileSync(f, 'utf8')); }
    catch (error) { throw new Error(`${f}: ${error.message}`); }
  }));
}

// Normaliza diferenças que não mudam o significado.
function normalize(section, entry) {
  if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return entry;
  const out = { ...entry };
  for (const key of ['definition', 'using', 'with_check', 'default']) {
    if (typeof out[key] === 'string') out[key] = out[key].replace(/\s+/g, ' ').trim();
  }
  if (Array.isArray(out.roles)) out.roles = [...out.roles].sort();
  if (Array.isArray(out.config)) out.config = [...out.config].sort();
  return out;
}

const stable = (v) => JSON.stringify(v, Object.keys(v ?? {}).sort());

function tableOf(section, key) {
  if (section === 'tables' || section === 'views') return key;
  if (section === 'table_grants') return key.split(' -> ')[0];
  if (['columns', 'constraints', 'indexes', 'policies', 'triggers'].includes(section)) {
    return key.split('.').slice(0, 2).join('.');
  }
  return null;
}

export function compareSnapshots(origin, dest) {
  const result = {};
  const has = (snap, section) => (snap.sections ? snap.sections.includes(section) : snap[section] !== undefined);
  for (const [section] of SECTIONS) {
    if (!has(origin, section) || !has(dest, section)) {
      result[section] = { onlyOrigin: [], onlyDest: [], changed: [], renamed: [], skipped: true };
      continue;
    }
    const a = origin[section] ?? {};
    const b = dest[section] ?? {};
    const onlyOrigin = [];
    const onlyDest = [];
    const changed = [];
    for (const key of Object.keys(a).sort()) {
      if (!(key in b)) { onlyOrigin.push(key); continue; }
      const na = normalize(section, a[key]);
      const nb = normalize(section, b[key]);
      if (stable(na) === stable(nb)) continue;
      const fields = typeof na === 'object' && na && !Array.isArray(na)
        ? [...new Set([...Object.keys(na), ...Object.keys(nb ?? {})])]
            .filter((f) => JSON.stringify(na[f]) !== JSON.stringify(nb?.[f]))
            .map((f) => ({ field: f, origin: na[f], dest: nb?.[f] }))
        : [{ field: '(valor)', origin: na, dest: nb }];
      changed.push({ key, fields });
    }
    for (const key of Object.keys(b).sort()) if (!(key in a)) onlyDest.push(key);

    // Constraints/índices com nome diferente mas mesma definição na mesma tabela.
    const renamed = [];
    if (section === 'constraints' || section === 'indexes') {
      for (const ka of [...onlyOrigin]) {
        const def = normalize(section, a[ka]).definition;
        const kb = onlyDest.find((k) => tableOf(section, k) === tableOf(section, ka)
          && normalize(section, b[k]).definition === def);
        if (kb) {
          renamed.push({ origin: ka, dest: kb });
          onlyOrigin.splice(onlyOrigin.indexOf(ka), 1);
          onlyDest.splice(onlyDest.indexOf(kb), 1);
        }
      }
    }
    result[section] = { onlyOrigin, onlyDest, changed, renamed };
  }
  return result;
}

export function countDifferences(result) {
  return Object.values(result).reduce(
    (n, s) => n + s.onlyOrigin.length + s.onlyDest.length + s.changed.length, 0,
  );
}

const fmt = (v) => (v === undefined ? '—' : `\`${JSON.stringify(v).replace(/`/g, "'").slice(0, 300)}\``);

export function renderReport(result, origin, dest, { originLabel, destLabel }) {
  const lines = [];
  const total = countDifferences(result);
  lines.push('# Comparação de estrutura: origem × destino', '');
  lines.push(`- Origem: ${originLabel} (PostgreSQL ${origin.server_version ?? '?'})`);
  lines.push(`- Destino: ${destLabel} (PostgreSQL ${dest.server_version ?? '?'})`);
  lines.push(`- Diferenças: **${total}**`);
  const skipped = SECTIONS.filter(([section]) => result[section].skipped).map(([, title]) => title);
  if (skipped.length) lines.push(`- **Não comparado** (exportação ausente em um dos lados): ${skipped.join(', ')}`);
  lines.push('');

  lines.push('## Tabelas reconstruídas no destino', '');
  lines.push('| Tabela | Na origem | Diferenças |', '|---|---|---|');
  for (const t of RECONSTRUCTED_TABLES) {
    const present = t in (origin.tables ?? {});
    let n = 0;
    for (const [section] of SECTIONS) {
      const s = result[section];
      const hit = (k) => tableOf(section, k) === t;
      n += s.onlyOrigin.filter(hit).length + s.onlyDest.filter(hit).length
        + s.changed.filter((c) => hit(c.key)).length;
    }
    lines.push(`| \`${t}\` | ${present ? 'sim' : '**não**'} | ${n} |`);
  }
  lines.push('');

  lines.push('## Resumo por seção', '', '| Seção | Só na origem | Só no destino | Diferentes | Só nome diferente |', '|---|---|---|---|---|');
  for (const [section, title] of SECTIONS) {
    const s = result[section];
    if (s.skipped) { lines.push(`| ${title} | não comparado | | | |`); continue; }
    lines.push(`| ${title} | ${s.onlyOrigin.length} | ${s.onlyDest.length} | ${s.changed.length} | ${s.renamed.length} |`);
  }
  lines.push('');

  for (const [section, title] of SECTIONS) {
    const s = result[section];
    if (!s.onlyOrigin.length && !s.onlyDest.length && !s.changed.length && !s.renamed.length) continue;
    lines.push(`## ${title}`, '');
    const prio = (k) => (RECONSTRUCTED_TABLES.includes(tableOf(section, k)) ? 0 : 1);
    const byPrio = (x, y) => prio(x) - prio(y) || x.localeCompare(y);
    if (s.onlyOrigin.length) {
      lines.push('**Só na origem (faltam no destino):**', '');
      for (const k of [...s.onlyOrigin].sort(byPrio)) lines.push(`- \`${k}\` ${fmt(normalize(section, origin[section][k]))}`);
      lines.push('');
    }
    if (s.onlyDest.length) {
      lines.push('**Só no destino:**', '');
      for (const k of [...s.onlyDest].sort(byPrio)) lines.push(`- \`${k}\` ${fmt(normalize(section, dest[section][k]))}`);
      lines.push('');
    }
    if (s.changed.length) {
      lines.push('**Diferentes:**', '', '| Objeto | Campo | Origem | Destino |', '|---|---|---|---|');
      for (const c of [...s.changed].sort((x, y) => byPrio(x.key, y.key))) {
        for (const f of c.fields) lines.push(`| \`${c.key}\` | ${f.field} | ${fmt(f.origin)} | ${fmt(f.dest)} |`);
      }
      lines.push('');
    }
    if (s.renamed.length) {
      lines.push('**Mesma definição, nome diferente (sem efeito funcional):**', '');
      for (const r of s.renamed) lines.push(`- \`${r.origin}\` → \`${r.dest}\``);
      lines.push('');
    }
  }
  return `${lines.join('\n')}\n`;
}

function main(argv) {
  const args = argv.slice(2);
  const strict = args.includes('--strict');
  const outIdx = args.indexOf('--out');
  const out = outIdx >= 0 ? args[outIdx + 1] : null;
  const files = args.filter((a, i) => !a.startsWith('--') && (outIdx < 0 || i !== outIdx + 1));
  if (files.length !== 2) {
    console.error('Uso: node scripts/schema-compare/compare.mjs <origem> <destino> [--out relatorio.md] [--strict]');
    return 2;
  }
  const [originFile, destFile] = files;
  const origin = loadSnapshot(originFile);
  const dest = loadSnapshot(destFile);
  const result = compareSnapshots(origin, dest);
  const report = renderReport(result, origin, dest, {
    originLabel: path.basename(originFile), destLabel: path.basename(destFile),
  });
  if (out) writeFileSync(out, report);
  else process.stdout.write(report);
  const total = countDifferences(result);
  console.error(`schema-compare: ${total} diferença(s)`);
  return strict && total > 0 ? 1 : 0;
}

if (process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])) {
  process.exitCode = main(process.argv);
}
