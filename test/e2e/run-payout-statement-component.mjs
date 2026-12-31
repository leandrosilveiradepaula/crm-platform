#!/usr/bin/env node
// Actual payouts table with the statement of a payout, fixture data and no CRM credentials: content, both themes, two sizes and axe WCAG A/AA.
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
const base = 'http://127.0.0.1:4193';
const server = spawn(process.execPath, [resolve(repo, 'node_modules/vite/bin/vite.js'), '--config', resolve(repo, 'test/e2e/component-qa/vite.payout-statement.config.mjs'), '--port', '4193'], {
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
            try { const response = await fetch(base + '/payout-statement.html'); if (response.ok) { ready = true; break; } } catch {}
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
            const open = async (query = '') => { await page.goto(`${base}/payout-statement.html?theme=${theme}${query}`); await page.getByRole('heading', { name: 'Repasses', exact: true }).waitFor({ timeout: 15000 }); };
            const rowOf = (name) => page.getByRole('table', { name: 'Repasses por profissional e mês' }).locator('tbody tr').filter({ hasText: name }).first();
            await open();
            const unpriced = page.getByRole('region', { name: /Sessões atendidas sem valor \(3\)/ });
            await unpriced.waitFor();
            await unpriced.getByRole('cell', { name: 'Sem valor registrado' }).waitFor();
            await unpriced.getByText('Plano sem o valor da consulta').waitFor();
            await unpriced.getByText('Mostrando 2 de 3.').waitFor();
            await unpriced.getByText(/antes do fechamento \(dia 5 de cada mês\)/).waitFor();
            assert.match(await unpriced.getByRole('link', { name: /Abrir o dia/ }).first().getAttribute('href'), /^\/agenda\?semana=2027-03-09&dia=2027-03-09$/);
            const first = rowOf('Ana Teste');
            assert.match(await first.getByRole('link', { name: 'PDF' }).getAttribute('href'), /\/api\/financeiro\/repasses\/demonstrativo\?repasse=one$/);
            assert.match(await first.getByRole('link', { name: 'CSV' }).getAttribute('href'), /repasse=one&formato=csv$/);
            await first.getByRole('button', { name: 'Ver sessões' }).click();
            const lines = page.getByRole('table', { name: /Sessões do repasse de Ana Teste em março de 2027/ });
            await lines.waitFor();
            await lines.getByText('02/03 10:00').waitFor();
            await lines.getByText('03/03 14:30').waitFor();
            await lines.getByText('Online').waitFor();
            await lines.getByText('Consultório').waitFor();
            await lines.getByText('sem valor').waitFor();
            await lines.getByText('Total (3 sessões)').waitFor();
            assert.equal(await lines.getByText(/Paciente|paciente/).count(), 0, 'o demonstrativo não mostra paciente');
            assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth || !!document.querySelector('.overflow-x-auto')), true);
            await page.addScriptTag({ path: axe });
            const report = await page.evaluate(() => window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa'] } }));
            assert.deepEqual(report.violations.map(v => ({ rule: v.id, nodes: v.nodes.length })), [], `axe ${theme} ${viewport.width}`);
            await first.getByRole('button', { name: 'Ocultar sessões' }).click();
            assert.equal(await lines.count(), 0);
            // A payout closed before the statement existed has no lines and says so; the deduction is shown.
            await rowOf('Bia Teste').getByRole('button', { name: 'Ver sessões' }).click();
            await page.getByText('fechado antes do demonstrativo existir').waitFor();
            // Send to the professional: success and the reason of a failure.
            await first.getByRole('button', { name: 'Enviar ao profissional' }).click();
            await page.getByText('Demonstrativo enviado.').waitFor();
            await open('&case=send-error');
            await rowOf('Ana Teste').getByRole('button', { name: 'Enviar ao profissional' }).click();
            await page.getByText('Já passaram 24 horas da última mensagem do profissional.').waitFor();
            assert.equal(await page.getByText('Demonstrativo enviado.').count(), 0);
            // A reader who can only view has the lines and the downloads, never the send button.
            await open('&role=view');
            assert.equal(await page.getByRole('link', { name: /Abrir o dia/ }).count(), 0, 'sem acesso à Agenda não há link');
            await page.getByText(/Peça à Recepção para registrar o valor na Agenda/).waitFor();
            assert.equal(await page.getByRole('button', { name: 'Enviar ao profissional' }).count(), 0);
            await rowOf('Ana Teste').getByRole('button', { name: 'Ver sessões' }).click();
            await page.getByRole('table', { name: /Sessões do repasse/ }).waitFor();
            // A failure to load shows the reason and no table.
            await open('&case=error');
            await rowOf('Ana Teste').getByRole('button', { name: 'Ver sessões' }).click();
            await page.getByText('Não foi possível abrir o demonstrativo.').waitFor();
            assert.equal(await page.getByRole('table', { name: /Sessões do repasse/ }).count(), 0);
            assert.deepEqual(errors, []);
            await page.close();
        }
    }
    console.log('PASS: demonstrativo do repasse (sessões, sem valor, repasse antigo, envio, só leitura, erro), temas claro e escuro, desktop e celular, axe A/AA');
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
