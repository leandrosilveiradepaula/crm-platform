import { readFile, mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
const p = await import(process.env.PLAYWRIGHT_CORE_PATH || 'playwright-core');
if (process.env.NEXT_PUBLIC_SUPABASE_URL !== 'http://127.0.0.1:54321' || process.env.CRM_E2E_BASE_URL !== 'http://127.0.0.1:3000' || process.env.CRM_E2E_BACKEND_ISOLATED !== 'true') throw Error('Unsafe target');
const accounts = JSON.parse(await readFile(process.env.CRM_E2E_ACCOUNTS_FILE, 'utf8'));
const dir = process.env.CRM_E2E_ARTIFACT_DIR; await mkdir(dir,{recursive:true});
const browser = await p.chromium.launch({headless:true,executablePath:process.env.CHROME_PATH,args:['--no-sandbox']});
const routes = [['hoje','/hoje'],['jornada','/leads'],['conversas','/atendimento'],['agenda','/agenda'],['tarefas','/activities'],['relatorios','/leads/indicadores'],['assistente','/assistente'],['configuracoes','/settings'],['config-agenda','/settings?tab=scheduling'],['config-pagamento','/settings?tab=scheduling&area=payment'],['cobrancas','/financeiro/saldos'],['revisao','/financeiro/revisao'],['pix','/financeiro/conciliacao']];
let failures=[];
for (let n=0;n<2;n++) {
 const context=await browser.newContext({viewport:{width:1440,height:960}}); const page=await context.newPage();
 try {
 await page.goto('http://127.0.0.1:3000/login',{waitUntil:'networkidle'}); await page.locator('input[name="email"]').fill(accounts[n].email); await page.locator('input[name="password"]').fill(accounts[n].password); await page.getByRole('button',{name:'Entrar',exact:true}).click(); await page.waitForURL(u=>!u.pathname.startsWith('/login'),{timeout:30000});
 for(const [size,width,height] of [['desktop',1440,960],['mobile',390,844]]) { await page.setViewportSize({width,height}); for(const [name,url] of routes) { try {
 await page.goto('http://127.0.0.1:3000'+url,{waitUntil:'networkidle',timeout:45000}); if(page.url().includes('/login')) throw Error('login redirect');
 for(const theme of ['light','dark']) {await page.locator('html').evaluate((e,d)=>e.classList.toggle('dark',d),theme==='dark'); await page.waitForTimeout(350); await page.screenshot({path:resolve(dir,`clinica-perfil${n+1}-${name}-${size}-${theme}.png`),fullPage:true});}
 if(n===0 && name==='jornada') { const card=page.locator('[data-qa-lead-card]').first(); if(await card.count()) {await card.click(); await page.waitForTimeout(1000); await page.screenshot({path:resolve(dir,`clinica-ficha-${size}.png`),fullPage:true});} else failures.push('ficha-sem-cartao-'+size); }
 }catch(e){failures.push(`perfil${n+1}-${name}-${size}: ${e.message.split('\n')[0]}`);}}
 }
 }catch(e){failures.push(`perfil${n+1}: ${e.message.split('\n')[0]}`)} finally {await context.close()}
}
await browser.close(); console.log('CLINIC_EVIDENCE_FAILURES='+JSON.stringify(failures)); if(failures.length)process.exitCode=1;
