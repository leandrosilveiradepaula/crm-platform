#!/usr/bin/env node
// Actual UI with local mock actions; no CRM credentials or external requests.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const playwright = await import(process.env.PLAYWRIGHT_CORE_PATH || 'playwright-core');
const chromium = playwright.chromium || playwright.default?.chromium;
const repo = resolve(fileURLToPath(new URL('.', import.meta.url)), '../..');
const chrome = process.env.CHROME_PATH || ['/usr/bin/google-chrome', '/usr/bin/chromium'].find(existsSync);
if (!chrome || !existsSync(chrome)) throw new Error('Chromium indisponível.');
const base = 'http://127.0.0.1:4189';
const server = spawn(process.execPath, [resolve(repo, 'node_modules/vite/bin/vite.js'), '--config', resolve(repo, 'test/e2e/component-qa/vite.config.mjs'), '--port', '4189'], {
    cwd: repo, env: { PATH: process.env.PATH || '/usr/bin:/bin', NODE_ENV: 'test' }, stdio: ['ignore', 'pipe', 'pipe'],
});
let output = '';
for (const stream of [server.stdout, server.stderr]) stream.on('data', chunk => { output = (output + chunk.toString()).slice(-4000); });
let browser;
try {
    let ready = false;
    for (let i = 0; i < 120; i++) {
        if (server.exitCode !== null) throw new Error('Servidor de teste encerrou: ' + output);
        if (output.includes(base)) {
            try { const response = await fetch(base + '/appointment-price.html'); if (response.ok) { ready = true; break; } } catch {}
        }
        await pause(250);
    }
    if (!ready) throw new Error('Servidor de teste não iniciou: ' + output);
    browser = await chromium.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox'] });
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => route.request().url().startsWith(base + '/') ? route.continue() : route.abort());
    await page.goto(base + '/appointment-price.html');
    await page.getByRole('button', { name: 'Valor da consulta', exact: true }).click();
    await page.getByText('Nenhum valor registrado para esta consulta.').waitFor();
    const select = page.getByLabel('Particular ou plano');
    await select.selectOption('plan:a');
    await page.getByRole('button', { name: 'Confirmar valor' }).click();
    await page.getByText(/Valor registrado: R\$\s*90,00 · Plano A/).waitFor();
    await page.getByRole('button', { name: 'Fechar valor da consulta' }).click();
    await page.getByRole('button', { name: 'Valor da consulta', exact: true }).click();
    await page.getByText(/Valor registrado: R\$\s*90,00 · Plano A/).waitFor();
    await page.evaluate(() => sessionStorage.setItem('synthetic-price-write-fail', '1'));
    await select.selectOption('particular');
    await page.getByRole('button', { name: 'Confirmar valor' }).click();
    await page.getByRole('alert').getByText('Valor alterado. Atualize os dados.').waitFor();
    await page.getByText(/Valor registrado: R\$\s*90,00 · Plano A/).waitFor();
    await page.evaluate(() => sessionStorage.removeItem('synthetic-price-write-fail'));
    await page.getByRole('button', { name: 'Atualizar dados' }).click();
    await select.selectOption('particular');
    await page.getByRole('button', { name: 'Confirmar valor' }).click();
    await page.getByText(/Valor registrado: R\$\s*150,00 · Particular/).waitFor();
    await page.screenshot({ path: '/tmp/crm-appointment-price-mobile.png', fullPage: true });
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.evaluate(() => document.documentElement.classList.add('dark'));
    await page.waitForTimeout(300);
    await page.screenshot({ path: '/tmp/crm-appointment-price-desktop-dark.png', fullPage: true });
    await page.evaluate(() => sessionStorage.setItem('synthetic-price-read-fail', '1'));
    await page.getByRole('button', { name: 'Fechar valor da consulta' }).click();
    await page.getByRole('button', { name: 'Valor da consulta', exact: true }).click();
    await page.getByRole('alert').getByText('Falha de leitura.').waitFor();
    assert.equal(await select.count(), 0);
    assert.deepEqual(errors, []);
    console.log('PASS: valores de plano e particular, persistência, falha de gravação e falha de leitura');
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
