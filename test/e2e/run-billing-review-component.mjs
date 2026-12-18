#!/usr/bin/env node
// Actual financial-review component with fixture data and no CRM credentials.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const playwright = await import(process.env.PLAYWRIGHT_CORE_PATH || 'playwright-core');
const chromium = playwright.chromium || playwright.default?.chromium;
const repo = resolve(fileURLToPath(new URL('.', import.meta.url)), '../..');
const chrome = process.env.CHROME_PATH || ['/usr/bin/google-chrome', '/usr/bin/chromium'].find(existsSync);
if (!chrome || !existsSync(chrome)) throw new Error('Chromium indisponível.');
const base = 'http://127.0.0.1:4191';
const server = spawn(process.execPath, [resolve(repo, 'node_modules/vite/bin/vite.js'), '--config', resolve(repo, 'test/e2e/component-qa/vite.billing-review.config.mjs'), '--port', '4191'], {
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
            try { const response = await fetch(base + '/billing-review.html'); if (response.ok) { ready = true; break; } } catch {}
        }
        await pause(250);
    }
    if (!ready) throw new Error('Servidor de teste não iniciou: ' + output);
    browser = await chromium.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox'] });
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } });
    page.setDefaultTimeout(30000);
    page.setDefaultNavigationTimeout(60000);
    const errors = [];
    page.on('pageerror', error => errors.push(error.stack || error.message));
    await page.route('**/*', route => route.request().url().startsWith(base + '/') ? route.continue() : route.abort());
    await page.goto(base + '/billing-review.html');
    try { await page.getByRole('heading', { name: 'Revisão financeira' }).waitFor({ timeout: 10000 }); }
    catch { throw new Error(`A tela não carregou: ${JSON.stringify(errors)}; servidor: ${output.slice(-1200)}`); }
    await page.getByText('Pagamento não verificado').waitFor();
    await page.getByText(/R\$\s*90,00 · Plano A/).waitFor();
    await page.getByText('Paciente ou serviço mudou; revisar valor').waitFor();
    await page.getByText('Pagamento anterior registrado; conferir').waitFor();
    assert.match(await page.getByRole('link', { name: 'Mais consultas' }).getAttribute('href'), /antes=/);
    assert.equal(await page.getByRole('button', { name: /marcar pago/i }).count(), 0);
    await page.locator('[data-qa-controls]').evaluate(element => { element.style.display = 'none'; });
    await page.screenshot({ path: resolve(tmpdir(), 'crm-billing-review-mobile.png'), fullPage: true });
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.evaluate(() => document.documentElement.classList.add('dark'));
    await page.waitForTimeout(300);
    await page.screenshot({ path: resolve(tmpdir(), 'crm-billing-review-desktop-dark.png'), fullPage: true });
    await page.locator('[data-qa-controls]').evaluate(element => { element.style.display = ''; });
    await page.getByText(/Falta sem aviso/).waitFor();
    await page.getByRole('button', { name: 'Remarcar' }).click();
    const confirm = page.getByRole('button', { name: 'Confirmar remarcação' });
    await page.getByText(/O horário perdido será cobrado, e a nova sessão também/).waitFor();
    assert.equal(await confirm.isEnabled(), true);
    assert.equal(await page.locator('option').filter({ hasText: /cobrar|abonar|isentar/i }).count(), 0);
    await page.setViewportSize({ width: 360, height: 800 });
    await page.screenshot({ path: resolve(tmpdir(), 'crm-change-patient-dark.png'), fullPage: true });
    await page.getByLabel(/Origem da remarcação/).selectOption('Profissional desmarcou');
    await page.getByText(/Sem cobrança pelo horário original/).waitFor();
    assert.equal(await confirm.isDisabled(), true);
    await page.getByLabel(/Esta consulta já foi paga/).selectOption('refund');
    await page.getByLabel(/Valor pago/).fill('90,00');
    assert.equal(await confirm.isEnabled(), true);
    await page.setViewportSize({ width: 360, height: 800 });
    await page.screenshot({ path: resolve(tmpdir(), 'crm-change-dark.png'), fullPage: true });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.getByRole('button', { name: 'Pendências' }).click();
    await page.getByText(/Crédito a aplicar/).waitFor();
    await page.getByText(/Devolução a fazer/).waitFor();
    await page.evaluate(() => document.documentElement.classList.remove('dark'));
    await page.waitForTimeout(300);
    await page.screenshot({ path: resolve(tmpdir(), 'crm-credits-light.png'), fullPage: true });
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true);
    await page.getByRole('button', { name: 'Vazio' }).click();
    await page.getByText('Nenhuma consulta realizada, falta ou cancelamento cobrável nesta página.').waitFor();
    await page.getByRole('button', { name: 'Erro' }).click();
    await page.getByRole('alert').getByText(/Não foi possível carregar/).waitFor();
    assert.deepEqual(errors, []);
    console.log('PASS: revisão, valor, pagamento desconhecido, paginação, dados alterados, vazio e erro');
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
