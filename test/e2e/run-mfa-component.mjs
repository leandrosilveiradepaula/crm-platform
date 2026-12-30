#!/usr/bin/env node
// Actual two-step sign-in screens with fixture data and no CRM credentials: the Segurança card and the login step,
// content and flow, both themes, two sizes and axe WCAG A/AA.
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
const server = spawn(process.execPath, [resolve(repo, 'node_modules/vite/bin/vite.js'), '--config', resolve(repo, 'test/e2e/component-qa/vite.mfa.config.mjs'), '--port', '4193'], {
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
            try { const response = await fetch(base + '/mfa.html'); if (response.ok) { ready = true; break; } } catch {}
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
            await page.route('**/*', route => route.request().url().startsWith(base + '/') || route.request().url().startsWith('data:') ? route.continue() : route.abort());
            const checkAxe = async (label) => {
                await page.addScriptTag({ path: axe });
                const report = await page.evaluate(() => window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa'] } }));
                assert.deepEqual(report.violations.map(v => ({ rule: v.id, nodes: v.nodes.length })), [], `axe ${label} ${theme} ${viewport.width}`);
            };
            const noScroll = async () => assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true, 'sem rolagem horizontal');
            const open = async (query) => { await page.goto(`${base}/mfa.html?theme=${theme}&${query}`); };

            // Card: off -> enroll -> recovery codes -> on.
            await open('view=card&case=off');
            await page.getByRole('heading', { name: 'Verificação em duas etapas' }).waitFor({ timeout: 15000 });
            await page.getByText('Desativada para a sua conta.').waitFor();
            await noScroll(); await checkAxe('card off');
            await page.getByRole('button', { name: 'Ativar' }).click();
            await page.getByLabel('Sua senha').fill('senha-certa');
            await page.getByRole('button', { name: 'Continuar' }).click();
            await page.getByRole('img', { name: 'Código QR para o aplicativo autenticador' }).waitFor();
            await page.getByText('JBSWY3DPEHPK3PXP').waitFor();
            await noScroll(); await checkAxe('card enroll');
            await page.getByLabel('Código do aplicativo').fill('123456');
            await page.getByRole('button', { name: 'Confirmar' }).click();
            await page.getByRole('heading', { name: 'Guarde os códigos de recuperação' }).waitFor();
            assert.equal(await page.getByRole('list', { name: 'Códigos de recuperação' }).getByRole('listitem').count(), 8);
            await noScroll(); await checkAxe('card codes');
            await page.getByRole('button', { name: 'Guardei os códigos' }).click();
            await page.getByText(/Ativada\. Códigos de recuperação restantes: 8\./).waitFor();
            await checkAxe('card on');

            // Card: required by the clinic cannot be turned off; the key missing blocks the start.
            await open('view=card&case=required');
            await page.getByText(/A clínica exige este passo de todas as pessoas\./).waitFor();
            assert.equal(await page.getByRole('button', { name: 'Desativar' }).isDisabled(), true);
            await page.getByRole('button', { name: 'Deixar de exigir' }).waitFor();
            await checkAxe('card required');
            await open('view=card&case=notready');
            assert.equal(await page.getByRole('button', { name: 'Ativar' }).isDisabled(), true);
            await page.getByText(/chave de proteção do sistema não está configurada/).first().waitFor();
            await open('view=card&case=member');
            await page.getByText('Desativada para a sua conta.').waitFor();
            assert.equal(await page.getByRole('button', { name: 'Exigir de todos' }).count(), 0);

            // Login step: verify with a wrong then a right code, and enroll with the recovery codes.
            await open('view=verify');
            await page.getByRole('heading', { name: 'Verificação em duas etapas' }).waitFor();
            await noScroll(); await checkAxe('login verify');
            await page.getByLabel('Código').fill('000000');
            await page.getByRole('button', { name: /Verificar/ }).click();
            await page.getByRole('alert').getByText(/Código incorreto/).waitFor();
            await checkAxe('login verify error');
            await open('view=enroll');
            await page.getByRole('heading', { name: 'Ative a verificação em duas etapas' }).waitFor();
            await page.getByRole('img', { name: 'Código QR para o aplicativo autenticador' }).waitFor();
            await noScroll(); await checkAxe('login enroll');
            await page.getByLabel('Código').fill('123456');
            await page.getByRole('button', { name: /Verificar/ }).click();
            await page.getByRole('heading', { name: 'Guarde os códigos de recuperação' }).waitFor();
            await page.getByRole('button', { name: 'Continuar' }).waitFor();
            await checkAxe('login codes');

            // The card shows a calm message when it cannot load.
            await open('view=card&case=error');
            await page.getByText('Não foi possível carregar agora.').waitFor();
            assert.deepEqual(errors, []);
            await page.close();
        }
    }
    console.log('PASS: verificação em duas etapas (cartão e passo do login), temas claro e escuro, desktop e celular, axe A/AA');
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
