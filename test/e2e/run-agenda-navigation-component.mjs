#!/usr/bin/env node
// Real Agenda component with synthetic slots, mocked actions and no external requests.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as pause } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const { chromium } = await import(process.env.PLAYWRIGHT_CORE_PATH || 'playwright-core');
const repo = resolve(fileURLToPath(new URL('.', import.meta.url)), '../..');
const chrome = process.env.CHROME_PATH || ['/usr/bin/google-chrome', '/usr/bin/chromium'].find(existsSync);
if (!chrome || !existsSync(chrome)) throw new Error('Chromium indisponível.');
const base = 'http://127.0.0.1:4192';
const server = spawn(process.execPath, [resolve(repo, 'node_modules/vite/bin/vite.js'), '--config', resolve(repo, 'test/e2e/agenda-navigation/vite.config.mjs')], {
    cwd: repo, env: { PATH: process.env.PATH || '', SystemRoot: process.env.SystemRoot || '', TEMP: process.env.TEMP || '', NODE_ENV: 'test' }, stdio: ['ignore', 'pipe', 'pipe'],
});
let output = '';
for (const stream of [server.stdout, server.stderr]) stream.on('data', chunk => { output = (output + chunk.toString()).slice(-4000); });
let browser;
try {
    let ready = false;
    for (let i = 0; i < 120; i++) {
        if (server.exitCode !== null) throw new Error('Servidor de teste encerrou: ' + output);
        try { if ((await fetch(base + '/')).ok) { ready = true; break; } } catch { /* still starting */ }
        await pause(250);
    }
    if (!ready) throw new Error('Servidor de teste não iniciou: ' + output);
    browser = await chromium.launch({ executablePath: chrome, headless: true, args: ['--no-sandbox'] });
    const page = await browser.newPage({ viewport: { width: 1440, height: 900 } });
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.route('**/*', route => route.request().url().startsWith(base + '/') ? route.continue() : route.abort());

    async function move(button, direction) {
        const columns = page.locator('#agenda-professional-columns');
        const before = await columns.evaluate(element => element.scrollLeft);
        await button.click();
        await page.waitForFunction(({ before, direction }) => {
            const element = document.querySelector('#agenda-professional-columns');
            return element && (element.scrollLeft - before) * direction > 1;
        }, { before, direction });
        // Smooth scrolling is asynchronous; wait until the browser has stopped moving.
        await columns.evaluate(element => new Promise((resolve, reject) => {
            let last = element.scrollLeft;
            let stable = 0;
            const deadline = performance.now() + 4000;
            const check = () => {
                if (performance.now() > deadline) return reject(new Error('Agenda scroll did not settle'));
                const current = element.scrollLeft;
                stable = Math.abs(current - last) < 0.5 ? stable + 1 : 0;
                last = current;
                if (stable >= 8) return resolve();
                requestAnimationFrame(check);
            };
            requestAnimationFrame(check);
        }));
    }

    async function checkBoundaries(label) {
        const next = page.getByRole('button', { name: 'Próximos profissionais' });
        const previous = page.getByRole('button', { name: 'Profissionais anteriores' });
        await next.waitFor({ state: 'visible', timeout: 5000 });
        assert.equal(await page.locator('#agenda-professional-columns > section').count(), 6, label + ': six synthetic columns');
        assert(await previous.isDisabled(), label + ': previous disabled at start');
        assert(await next.isEnabled(), label + ': next enabled at start');
        for (let i = 0; i < 10 && await next.isEnabled(); i++) await move(next, 1);
        assert(await next.isDisabled(), label + ': next disabled at end');
        assert(await previous.isEnabled(), label + ': previous enabled at end');
        for (let i = 0; i < 10 && await previous.isEnabled(); i++) await move(previous, -1);
        assert(await previous.isDisabled(), label + ': previous disabled at start again');
        assert(await next.isEnabled(), label + ': next enabled at start again');
    }

    await page.goto(base + '/?mode=week');
    await page.getByRole('button', { name: 'Dia', exact: true }).click();
    await checkBoundaries('week -> day');
    await page.getByRole('button', { name: 'Semana', exact: true }).click();
    await page.getByRole('button', { name: 'Dia', exact: true }).click();
    await checkBoundaries('day -> week -> day');
    const free = page.locator('summary').filter({ hasText: 'Livre' }).first();
    await free.click();
    await free.locator('..').getByRole('button', { name: 'Agendar neste horário' }).click();
    const booking = page.getByRole('dialog', { name: 'Agendar horário' });
    await booking.waitFor();
    assert.equal(await booking.getAttribute('data-professional'), 'p0');
    assert.equal(await booking.getAttribute('data-start'), '2026-12-21T14:00:00Z');
    await page.goto(base + '/?mode=week&closedDay=1');
    await page.locator('summary').filter({ hasText: /Livre 15:15/ }).waitFor();
    const externalFree = page.locator('summary').filter({ hasText: /Livre 15:15/ });
    await externalFree.click();
    assert(await externalFree.locator('..').getByRole('button', { name: 'Agendar neste horário' }).isDisabled(), 'external booking is visible and disabled');
    await page.getByRole('button', { name: 'Dia', exact: true }).click();
    await page.getByRole('button', { name: /sáb\s*26/i }).click();
    await page.locator('summary').filter({ hasText: /Livre 15:15/ }).waitFor();

    await page.goto(base + '/?cards=1&external=1');
    const externalCard = page.locator('summary[aria-label^="Abrir ações de Paciente fictício"]');
    await externalCard.click();
    for (const label of ['Veio', 'Faltou', 'Remarcar', 'Cancelar']) {
        assert(await externalCard.locator('..').getByRole('button', { name: label, exact: true }).isDisabled(), 'external ' + label + ' is visible and disabled');
    }
    await page.goto(base + '/?cards=1');
    const crmCard = page.locator('summary[aria-label^="Abrir ações de Paciente fictício"]');
    await crmCard.click();
    await crmCard.locator('..').getByRole('button', { name: 'Cancelar', exact: true }).click();
    const cancelDialog = page.getByRole('dialog', { name: 'Gerenciar horário' });
    await cancelDialog.waitFor();
    assert.equal(await cancelDialog.getAttribute('data-cancel'), 'a1', 'cancel action targets the selected appointment');
    assert.deepEqual(errors, []);
    console.log('PASS: agenda navigation, booking and appointment actions for CRM and external slots');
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
