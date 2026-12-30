#!/usr/bin/env node
// Actual plan-and-usage card with fixture data and no CRM credentials: content, both themes, two sizes and axe WCAG A/AA.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const playwright = await import(process.env.PLAYWRIGHT_CORE_PATH || 'playwright-core');
const chromium = playwright.chromium || playwright.default?.chromium;
const require = createRequire(import.meta.url);
const repo = resolve(fileURLToPath(new URL('.', import.meta.url)), '../..');
const chrome = process.env.CHROME_PATH || ['/usr/bin/google-chrome', '/usr/bin/chromium'].find(existsSync);
if (!chrome || !existsSync(chrome)) throw new Error('Chromium indisponível.');
const base = 'http://127.0.0.1:4192';
const server = spawn(process.execPath, [resolve(repo, 'node_modules/vite/bin/vite.js'), '--config', resolve(repo, 'test/e2e/component-qa/vite.plan-usage.config.mjs'), '--port', '4192'], {
    windowsHide: true, cwd: repo, env: { PATH: process.env.PATH || '/usr/bin:/bin', NODE_ENV: 'test', NO_COLOR: '1' }, stdio: ['ignore', 'pipe', 'pipe'],
});
let output = '';
for (const stream of [server.stdout, server.stderr]) stream.on('data', chunk => { output = (output + chunk.toString()).slice(-4000); });
let browser;
try {
    let ready = false;
    for (let i = 0; i < 120; i++) {
        if (server.exitCode !== null) throw new Error('Servidor de teste encerrou: ' + output);
        if (output.includes('127.0.0.1')) {
            try { const response = await fetch(base + '/plan-usage.html'); if (response.ok) { ready = true; break; } } catch {}
        }
        await pause(250);
    }
    if (!ready) throw new Error('Servidor de teste não iniciou: ' + output);
    browser = await chromium.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox'] });
    const axe = process.env.CRM_QA_AXE_MIN_PATH || require.resolve('axe-core/axe.min.js');
    for (const theme of ['light', 'dark']) {
        for (const viewport of [{ width: 1366, height: 900 }, { width: 390, height: 844 }]) {
            const page = await browser.newPage({ viewport });
            page.setDefaultTimeout(30000);
            const errors = [];
            page.on('pageerror', error => errors.push(error.stack || error.message));
            await page.route('**/*', route => route.request().url().startsWith(base + '/') ? route.continue() : route.abort());
            const open = async (fixture) => { await page.goto(`${base}/plan-usage.html?theme=${theme}&case=${fixture}`); await page.getByRole('heading', { name: 'Plano e uso do mês' }).waitFor({ timeout: 15000 }); };
            await open('trial');
            await page.getByText(/Plano\s*Básico/).waitFor();
            await page.getByText(/O teste vai até 24\/01\/2027/).waitFor();
            await page.getByText('Em teste').waitFor();
            await page.getByText('4 de 5').waitFor();
            await page.getByText('3 ativas e 1 convites pendentes.').waitFor();
            await page.getByText('480 de 1000').waitFor();
            assert.equal(await page.getByRole('progressbar').count(), 3);
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'sem rolagem horizontal');
            await page.addScriptTag({ path: axe });
            const report = await page.evaluate(() => window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa'] } }));
            assert.deepEqual(report.violations.map(v => ({ rule: v.id, nodes: v.nodes.length })), [], `axe ${theme} ${viewport.width}`);
            await open('active');
            await page.getByText(/Período pago até 09\/02\/2027/).waitFor();
            await page.getByText('200 (sem limite)').waitFor();
            assert.equal(await page.getByRole('progressbar').count(), 2);
            await open('none');
            await page.getByText('Esta clínica não tem limites definidos.').waitFor();
            assert.equal(await page.getByRole('progressbar').count(), 0);
            await page.goto(`${base}/plan-usage.html?theme=${theme}&case=error`);
            await pause(500);
            assert.equal(await page.getByRole('heading', { name: 'Plano e uso do mês' }).count(), 0);
            assert.deepEqual(errors, []);
            await page.close();
        }
    }
    console.log('PASS: plano e uso (teste, ativo, sem plano, erro), temas claro e escuro, desktop e celular, axe A/AA');
} finally {
    if (browser) await browser.close();
    if (server.exitCode === null && server.signalCode === null) {
        await new Promise(resolveExit => {
            const timeout = setTimeout(() => server.kill('SIGKILL'), 5000);
            server.once('exit', () => { clearTimeout(timeout); resolveExit(); });
            server.kill('SIGTERM');
        });
    }
}
