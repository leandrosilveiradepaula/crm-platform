#!/usr/bin/env node
// Prepaid packages: the Finance follow-up screen and the patient's tab, fixture data and no CRM credentials:
// content, confirmation with the statement, cancellation, selling, catalog, Pix by WhatsApp, read-only, errors, both themes, two sizes and axe WCAG A/AA.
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
const base = 'http://127.0.0.1:4194';
const server = spawn(process.execPath, [resolve(repo, 'node_modules/vite/bin/vite.js'), '--config', resolve(repo, 'test/e2e/component-qa/vite.package-sales.config.mjs'), '--port', '4194'], {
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
            try { const response = await fetch(base + '/package-sales.html'); if (response.ok) { ready = true; break; } } catch {}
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
            const open = async (query = '') => { await page.goto(`${base}/package-sales.html?theme=${theme}${query}`); await page.getByRole('heading', { name: 'Pacotes de sessões', level: 1 }).waitFor({ timeout: 15000 }); };
            await open();
            const waiting = page.getByRole('list', { name: 'Pacotes aguardando pagamento' });
            await waiting.waitFor();
            assert.equal(await waiting.getByRole('listitem').count(), 3);
            await waiting.getByText('Nenhum crédito do mesmo valor no extrato importado.').waitFor();
            await waiting.getByText('Há um crédito do mesmo valor no extrato, ainda sem uso.').first().waitFor();
            await page.getByRole('list', { name: 'Pacotes pagos ou cancelados' }).getByText(/Cancelado em/).waitFor();
            // The patient tab: the sale form, the packages with the Pix to copy and a QR, nothing to confirm there.
            const tab = page.getByRole('region', { name: 'Pacotes de sessões' });
            await tab.getByRole('list', { name: 'Pacotes do paciente' }).waitFor();
            await tab.getByText('Pago', { exact: true }).waitFor();
            await tab.getByRole('img', { name: /QR Code Pix de R\$\s?900,00 do pacote Pacote de 10 sessões/ }).waitFor();
            assert.match(await tab.getByLabel('Código Pix copia e cola').first().inputValue(), /BR\.GOV\.BCB\.PIX/);
            await tab.getByText('O crédito só aparece para o paciente depois que o Financeiro conferir o pagamento no extrato.').waitFor();
            // The page header bleeds into the margin of the app shell (-mx-3), which this harness does not have: it is not measured.
            const overflow = await page.evaluate(() => [...document.querySelectorAll('body *')]
                .filter((element) => !element.closest('[class*="-mx-3"]')).every((element) => element.getBoundingClientRect().right <= innerWidth + 1) ? null
                : [...document.querySelectorAll('body *')].filter((element) => !element.closest('[class*="-mx-3"]') && element.getBoundingClientRect().right > innerWidth + 1)
                    .slice(0, 3).map((element) => `${element.tagName}.${String(element.className).slice(0, 60)} ${Math.round(element.getBoundingClientRect().right)}`));
            assert.equal(overflow, null, `sem rolagem horizontal (${theme} ${viewport.width}): ${JSON.stringify(overflow)}`);
            await page.addScriptTag({ path: axe });
            const report = await page.evaluate(() => window.axe.run(document, { runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa'] } }));
            assert.deepEqual(report.violations.map(v => ({ rule: v.id, nodes: v.nodes.length })), [], `axe ${theme} ${viewport.width}`);

            // Confirm with the statement: a warning on the credit must be checked first.
            await waiting.getByRole('listitem').filter({ hasText: 'Paciente de teste' }).getByRole('button', { name: /Confirmar crédito de 11\/02\/2027/ }).click();
            const dialog = page.getByRole('dialog', { name: 'Confirmar pagamento do pacote' });
            await dialog.waitFor();
            const sure = dialog.getByRole('button', { name: 'Conferi o crédito no extrato' });
            assert.equal(await sure.isDisabled(), true);
            await dialog.getByRole('checkbox').check();
            assert.equal(await sure.isDisabled(), false);
            await sure.click();
            await dialog.waitFor({ state: 'detached' });
            // A refusal of the database is shown in the dialog.
            await open('&case=confirm-error');
            await page.getByRole('list', { name: 'Pacotes aguardando pagamento' }).getByRole('button', { name: /Confirmar crédito de 11\/02\/2027/ }).first().click();
            await page.getByRole('dialog').getByRole('button', { name: 'Conferi o crédito no extrato' }).click();
            await page.getByRole('dialog').getByText('O valor do crédito não é igual ao valor do pacote. Confira o extrato.').waitFor();
            await page.keyboard.press('Escape');
            // Cancelling asks first.
            await open();
            await page.getByRole('list', { name: 'Pacotes aguardando pagamento' }).getByRole('button', { name: 'Cancelar pacote' }).first().click();
            const cancelDialog = page.getByRole('dialog', { name: 'Cancelar pacote' });
            await cancelDialog.getByText(/fica sem uso no extrato/).waitFor();
            await cancelDialog.getByRole('button', { name: 'Cancelar o pacote' }).click();
            await cancelDialog.waitFor({ state: 'detached' });
            // The catalog fills in the sale form; the value can still be adjusted.
            const pickTab = page.getByRole('region', { name: 'Pacotes de sessões' });
            await pickTab.getByLabel('Pacote do catálogo').selectOption({ index: 2 });
            assert.equal(await pickTab.getByLabel('Nome do pacote').inputValue(), 'Pacote de 5 sessões');
            assert.equal(await pickTab.getByLabel('Valor (R$)').inputValue(), '500,00');
            // Sending the Pix by WhatsApp asks first and says that it does not confirm payment.
            const firstOpen = page.getByRole('list', { name: 'Pacotes aguardando pagamento' }).getByRole('listitem').first();
            await firstOpen.getByRole('button', { name: 'Enviar Pix por WhatsApp' }).click();
            await firstOpen.getByRole('button', { name: 'Cancelar', exact: true }).click();
            await firstOpen.getByRole('button', { name: 'Enviar Pix por WhatsApp' }).click();
            await firstOpen.getByRole('button', { name: 'Confirmar envio' }).click();
            await firstOpen.getByText('Pix enviado. O crédito só vale depois da conferência no extrato.').waitFor();
            await open('&case=send-manual');
            await page.getByRole('list', { name: 'Pacotes aguardando pagamento' }).getByRole('button', { name: 'Enviar Pix por WhatsApp' }).first().click();
            await page.getByRole('button', { name: 'Confirmar envio' }).click();
            assert.equal(await page.getByRole('link', { name: 'Abrir WhatsApp' }).getAttribute('href'), 'https://wa.me/5511999990000?text=Pix');
            await open('&case=send-error');
            await page.getByRole('list', { name: 'Pacotes aguardando pagamento' }).getByRole('button', { name: 'Enviar Pix por WhatsApp' }).first().click();
            await page.getByRole('button', { name: 'Confirmar envio' }).click();
            await page.getByText(/Registre antes a autorização de cobranças por WhatsApp/).waitFor();
            // The catalog of the clinic is edited and saved on the follow-up screen; a refusal is shown.
            await open();
            const catalog = page.getByRole('region', { name: 'Catálogo de pacotes' });
            assert.equal(await catalog.getByRole('listitem').count(), 2);
            await catalog.getByRole('button', { name: 'Adicionar pacote' }).click();
            await catalog.getByLabel('Nome do pacote').last().fill('Pacote de 20 sessões');
            await catalog.getByLabel('Valor (R$)').last().fill('1700,00');
            await catalog.getByRole('button', { name: 'Salvar catálogo' }).click();
            await catalog.getByText('Catálogo salvo.').waitFor();
            await open('&case=catalog-error');
            await page.getByRole('region', { name: 'Catálogo de pacotes' }).getByRole('button', { name: 'Salvar catálogo' }).click();
            await page.getByRole('region', { name: 'Catálogo de pacotes' }).getByText('Há dois pacotes com o nome "Pacote".').waitFor();
            await open();
            // Selling from the patient tab shows the new package with its Pix.
            const sellTab = page.getByRole('region', { name: 'Pacotes de sessões' });
            await sellTab.getByLabel('Nome do pacote').fill('Pacote de 4 sessões');
            await sellTab.getByLabel('Valor (R$)').fill('360,00');
            await sellTab.getByRole('button', { name: 'Vender pacote' }).click();
            await sellTab.getByText('Pacote registrado. Envie o Pix ao paciente').waitFor();
            await sellTab.getByText('Pacote de 4 sessões · R$').first().waitFor();
            await sellTab.getByRole('button', { name: 'Copiar código Pix' }).first().waitFor();
            // The reason of a refusal is shown; the clinic without a Pix key is told on the follow-up screen.
            await open('&case=sell-error');
            await page.getByRole('region', { name: 'Pacotes de sessões' }).getByLabel('Nome do pacote').fill('Pacote');
            await page.getByRole('region', { name: 'Pacotes de sessões' }).getByLabel('Valor (R$)').fill('100,00');
            await page.getByRole('region', { name: 'Pacotes de sessões' }).getByRole('button', { name: 'Vender pacote' }).click();
            await page.getByText(/Cadastre a chave Pix, o nome e a cidade da clínica/).waitFor();
            await open('&case=no-pix');
            await page.getByText(/ainda não cadastrada: sem ela não é possível vender/).waitFor();
            // Read-only: no sale form, no confirm and no cancel; the data is still there.
            await open('&role=view');
            assert.equal(await page.getByRole('button', { name: /Confirmar crédito|Cancelar pacote|Vender pacote|Enviar Pix|Salvar catálogo|Adicionar pacote/ }).count(), 0);
            await page.getByRole('region', { name: 'Catálogo de pacotes' }).getByText('Pacote de 10 sessões · R$ 900,00').waitFor();
            assert.equal(await page.getByLabel('Nome do pacote').count(), 0);
            await page.getByRole('list', { name: 'Pacotes aguardando pagamento' }).waitFor();
            // Failures to load say so and show no list.
            await open('&case=load-error');
            await page.getByText('Não foi possível carregar os pacotes.').first().waitFor();
            assert.equal(await page.getByRole('list', { name: 'Pacotes aguardando pagamento' }).count(), 0);
            await open('&case=list-error');
            await page.getByRole('region', { name: 'Pacotes de sessões' }).getByText('Não foi possível carregar os pacotes do paciente.').waitFor();
            await open('&case=empty');
            await page.getByText('Nenhum pacote vendido a este paciente.').waitFor();
            assert.deepEqual(errors, []);
            await page.close();
        }
    }
    console.log('PASS: pacotes de sessões (acompanhamento, conferência pelo extrato, cancelamento, venda, catálogo, envio do Pix por WhatsApp, só leitura, erros), temas claro e escuro, desktop e celular, axe A/AA');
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
