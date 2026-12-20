#!/usr/bin/env node
// Isolated browser exercise of the actual component with synthetic in-memory actions.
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
const base = 'http://127.0.0.1:4188';
// Explicitly omit CRM credentials and all other inherited application variables.
const server = spawn(process.execPath, [resolve(repo, 'node_modules/vite/bin/vite.js'), '--config', resolve(repo, 'test/e2e/component-qa/vite.config.mjs'), '--port', '4188'], {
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
            try { const response = await fetch(base + '/monthly-due-day.html'); if (response.ok) { ready = true; break; } } catch {}
        }
        await pause(250);
    }
    if (!ready) throw new Error('Servidor de teste não iniciou: ' + output);
    browser = await chromium.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox'] });
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => route.request().url().startsWith(base + '/') ? route.continue() : route.abort());
    await page.goto(base + '/monthly-due-day.html');
    const select = page.getByLabel('Dia da cobrança deste paciente');
    const save = page.getByRole('button', { name: 'Salvar dia' });
    const saved = text => page.getByText(text, { exact: true }).waitFor();
    const reopen = async () => { await page.getByRole('button', { name: 'Fechar ficha' }).click(); await page.getByRole('button', { name: 'Abrir ficha' }).click(); };

    await saved('Salvo: dia 5 (padrão)');
    assert.equal(await select.inputValue(), '');
    await select.selectOption('31');
    await save.click();
    await saved('Salvo: dia 31');
    await reopen();
    await saved('Salvo: dia 31');
    assert.equal(await select.inputValue(), '31');
    await page.getByRole('button', { name: 'Paciente B' }).click();
    await saved('Salvo: dia 5 (padrão)');
    await page.getByRole('button', { name: 'Paciente A' }).click();
    await saved('Salvo: dia 31');

    await page.evaluate(() => sessionStorage.setItem('synthetic-fail-write', 'true'));
    await select.selectOption('');
    await save.click();
    await page.getByRole('alert').getByText('Falha sintética de gravação.').waitFor();
    await saved('Salvo: dia 31');
    assert.equal(await select.inputValue(), '31');
    await reopen();
    await saved('Salvo: dia 31');
    await page.evaluate(() => sessionStorage.removeItem('synthetic-fail-write'));
    await select.selectOption('');
    await save.click();
    await saved('Salvo: dia 5 (padrão)');
    await reopen();
    await saved('Salvo: dia 5 (padrão)');

    await page.evaluate(() => sessionStorage.setItem('synthetic-fail-read', 'true'));
    await reopen();
    await page.getByRole('alert').getByText('Falha sintética de leitura.').waitFor();
    assert.equal(await page.getByText('Salvo: dia 5 (padrão)', { exact: true }).count(), 0);
    assert.equal(await select.count(), 0);
    await page.evaluate(() => sessionStorage.removeItem('synthetic-fail-read'));
    await page.getByRole('button', { name: 'Tentar novamente' }).click();
    await saved('Salvo: dia 5 (padrão)');
    assert.deepEqual(errors, []);
    console.log('PASS: padrão, salvar, reabrir, outro paciente, falhas de gravação/leitura, limpar e tentar novamente');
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
