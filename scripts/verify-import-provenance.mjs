#!/usr/bin/env node
// Verifies that the source-import commit contains only files that are
// byte-identical (same Git blob id) to the certified CRM Infodive tree, plus
// files this repository already owned before the import. Read-only: fetches
// the public certified commit anonymously into a temporary repository.
// Usage: node scripts/verify-import-provenance.mjs <import-commit>
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const SOURCE_URL = 'https://github.com/leandrosilveiradepaula/crm-infodive';
export const SOURCE_SHA = '5e3bf3dfcabba6200f02e53ffef0bce919e92675';
export const SOURCE_TREE = 'de0085db57c53d0f7a324b656c4ce8f219e76be6';

const git = (args, cwd) => execFileSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const tree = (rev, cwd) => new Map(git(['ls-tree', '-r', rev], cwd).split('\n').filter(Boolean)
    .map((line) => { const [meta, path] = line.split('\t'); return [path, meta.split(' ')[2]]; }));

const importCommit = process.argv[2];
if (!/^[0-9a-f]{40}$/.test(importCommit || '')) throw new Error('IMPORT_PROVENANCE_USAGE');
const imported = tree(importCommit);
const before = tree(importCommit + '^');
const scratch = mkdtempSync(join(tmpdir(), 'crm-import-provenance-'));
try {
    git(['init', '-q'], scratch);
    git(['fetch', '-q', '--depth', '1', SOURCE_URL, SOURCE_SHA], scratch);
    if (git(['rev-parse', 'FETCH_HEAD^{tree}'], scratch).trim() !== SOURCE_TREE) throw new Error('IMPORT_PROVENANCE_SOURCE_TREE_MISMATCH');
    const source = tree('FETCH_HEAD', scratch);
    const offenders = [];
    let identical = 0;
    for (const [path, blob] of imported) {
        if (before.has(path)) continue; // owned by this repository before the import (e.g. .gitignore)
        if (source.get(path) === blob) { identical += 1; continue; }
        offenders.push(path);
    }
    if (offenders.length) {
        console.error('IMPORT_PROVENANCE=FAIL; not byte-identical to the certified source:\n' + offenders.join('\n'));
        process.exit(1);
    }
    console.log(`IMPORT_PROVENANCE=PASS; source=${SOURCE_SHA}; identical_files=${identical}`);
} finally {
    rmSync(scratch, { recursive: true, force: true });
}
