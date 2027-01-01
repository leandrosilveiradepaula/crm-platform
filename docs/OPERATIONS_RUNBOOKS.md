# Roteiros de operação

Escrito em 30/12/2026 (passo 4 da [prontidão para SaaS](../_bmad-output/research-saas-readiness/research-saas-readiness.md)). Aqui estão o acompanhamento do sistema e os roteiros que **só descrevem**: ambiente de homologação, backup e restauração, passagem para planos pagos e troca da chave de cifra. Nenhum deles foi executado. Criar projeto, mudar plano ou custo depende de decisão do proprietário (regra do `CLAUDE.md`).

## 1. Acompanhar o sistema

**Tarefas agendadas.** Cada execução das cinco rotinas (`lead-inactivity`, `appointment-reminders`, `monthly-pix-issuance`, `professional-payouts`, `agenda-alerts`) grava uma linha em `cron_runs`: início, fim, `ok`/`partial`/`failed`, contagens e um erro curto sem e-mail nem número longo. `partial` significa que a rotina terminou, mas uma etapa que antes falhava em silêncio (`.catch(() => 0)`) falhou; o texto diz qual. Cada linha guarda também `durationMs` no resumo; uma execução que usou 75% ou mais do limite de tempo da rotina (120 s, ou 60 s em `agenda-alerts`) termina como `partial` com o texto `slow: X s of Y s`, para o operador ver o limite se aproximando (as rotinas percorrem as empresas uma a uma) antes de uma execução ser cortada. Se isso aparecer, a saída é dividir a rotina por grupos de empresas ou migrar para um plano com limite maior. As linhas com mais de 30 dias são apagadas pela rotina diária.

- Pelo terminal do operador: `node scripts/provision-organization.mjs ops-status` mostra a última execução de cada rotina, marca `ATRASADA` a que não roda há mais de 36 horas (1,5 vez o intervalo) e lista o que não terminou `ok` nos últimos 7 dias.
- Por HTTP: `GET /api/ops/status` com `Authorization: Bearer <CRON_SECRET>` devolve o mesmo em JSON (sem dados de pacientes).

**Site fora do ar.** `GET /api/health` responde 200 quando o sistema alcança o banco e 503 quando não alcança; não devolve dado nenhum. O workflow `.github/workflows/uptime-check.yml` chama essa rota e a página `/login` a cada 30 minutos. Quando falha, o GitHub avisa por e-mail as pessoas que acompanham falhas de workflow do repositório. Para ligar:

1. No GitHub: Settings → Secrets and variables → Actions → aba Variables → New repository variable, nome `CRM_PUBLIC_URL`, valor o endereço público sem barra no fim.
2. Conferir em Settings → Notifications (da conta) que as falhas de Actions chegam por e-mail.

Sem a variável o job é ignorado. O GitHub desliga workflows agendados de repositório sem atividade por 60 dias; um commit religa. Não é monitoramento profissional (30 min de intervalo, um ponto de vista só): serve até a comercialização.

## 2. Duas etapas e acesso perdido

A verificação em duas etapas é do próprio sistema (aplicativo autenticador), sem mexer no Supabase Auth. Cada pessoa ativa em Configurações → Segurança; o administrador pode exigir de todos. Exigir só funciona com `CRM_SECRETS_KEY` configurada: sem a chave o sistema recusa ligar e recusa o login de quem a clínica obriga.

Quando alguém perde o celular **e** os códigos de recuperação:

- `node scripts/provision-organization.mjs mfa-reset --email pessoa@exemplo.com.br --yes` remove a verificação dessa pessoa (fica registrado em `organization_events`). Ela entra só com a senha e, se a clínica exige, ativa de novo no mesmo acesso.
- Se a própria clínica ficou sem acesso (por exemplo, a chave foi trocada e as senhas de segurança não abrem): `node scripts/provision-organization.mjs mfa-optional --org <id> --yes` deixa a verificação de ser obrigatória.

Antes de usar, confirmar quem pede (a mesma regra do link de nova senha: pessoa identificada pelo responsável da clínica).

## 3. Ambiente de homologação (roteiro)

Hoje existe **um** projeto Supabase e uma implantação Vercel (`crm-homologacao`, listado como produção). Para separar:

1. **Decisão e custo:** um segundo projeto Supabase gratuito e uma segunda implantação Vercel (ambiente de Preview) não têm custo no plano atual, mas criar projetos depende de autorização do proprietário.
2. **Banco:** criar o projeto, aplicar as migrations na ordem com `npx supabase db push` apontado para ele (nunca para o de produção), conferir com `scripts/verify_platform_bootstrap.sql`. Só dados sintéticos; nada copiado de produção.
3. **Aplicação:** na Vercel, variáveis do ambiente Preview apontando para o projeto novo (`NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, `SUPABASE_SERVICE_ROLE_KEY`, `SESSION_SECRET`, `CRON_SECRET`, `CRM_SECRETS_KEY`), todas **diferentes** das de produção. Chaves de WhatsApp/IA reais não entram ali.
4. **QA autenticado:** com o ambiente pronto, religar a pista `crm-b4-authenticated.yml` (hoje desligada) usando `test/e2e/provision-qa-auth.mjs` para criar duas clínicas e quatro perfis sintéticos.
5. **Regra de uso:** migration nova passa primeiro pela homologação; só depois do merge vai para produção, como hoje.

## 4. Backup e restauração (roteiro)

**Situação atual:** o Supabase gratuito não faz backup automático nem recuperação pontual. Quem perder o projeto perde os dados. Enquanto o sistema está em desenvolvimento (sem dados reais de pacientes) isso é aceito; **deixa de ser aceitável no primeiro dado real**.

Cópia manual, enquanto não houver plano pago (só com dados de teste hoje):

1. `npx supabase db dump --linked -f schema.sql` e `npx supabase db dump --linked --data-only -f dados.sql` (precisa de login na CLI e da senha do banco, digitadas no terminal, nunca em arquivo do repositório).
2. Guardar os arquivos **fora** do repositório, cifrados (os dados são de saúde), com data no nome.
3. Os arquivos dos buckets (anexos, comprovantes) não entram no dump: copiar à parte.

Restauração (ensaiar antes de precisar): criar um projeto vazio descartável, aplicar `schema.sql` e depois `dados.sql` com `psql`, abrir o sistema apontado para ele e conferir login, agenda e financeiro. Registrar quanto tempo levou. Só depois disso o backup conta como existente.

Na comercialização: plano pago do Supabase com backup diário (e recuperação pontual se o risco justificar), conferindo na época os valores e a retenção de cada plano. Definir por escrito quanto tempo de dados a clínica aceita perder (RPO) e quanto tempo aceita ficar sem sistema (RTO).

## 5. Passagem para planos pagos (lista de conferência)

Decidido pelo proprietário: só na comercialização. Quando chegar o dia:

- [ ] Supabase em plano com backup diário; ligar a proteção contra senha vazada (Authentication → Providers → Email; é configuração de autenticação, só o proprietário muda).
- [ ] Vercel em plano que permita uso comercial; conferir o limite de duração e a frequência das rotinas agendadas.
- [ ] Com frequência maior de rotinas: `agenda-alerts` a cada poucos minutos (hoje diária por limite do plano) e o prazo de 120 s por execução revisto se houver muitas clínicas.
- [ ] Domínio próprio no sistema; conferir `Strict-Transport-Security` (já enviado, sem `includeSubDomains`) e, só então, avaliar `includeSubDomains`/preload.
- [ ] Variável `CRM_PUBLIC_URL` do GitHub apontando para o endereço final.
- [ ] Ambiente de homologação separado (seção 3) e backup ensaiado (seção 4).
- [ ] Contrato de operador de dados, termos de uso e política de privacidade revisados (passo 5 da ordem sugerida).

## 6. Troca da chave de cifra

`CRM_SECRETS_KEY` (32 bytes em base64) cifra as credenciais que a clínica guarda e os segredos da verificação em duas etapas. Onde há valores cifrados:

| Tabela | Colunas |
| --- | --- |
| `service_agent_llm` | `api_key_ciphertext` |
| `channel_connections` | `verify_token_ciphertext`, `app_secret_ciphertext`, `access_token_ciphertext` |
| `clinica_total_connection` | `api_key_ciphertext` |
| `web_push_keys` | `private_key_ciphertext` (chave dos alertas no celular; criada uma vez, sem tela para salvar de novo) |
| `user_mfa` | `secret_sealed` |

O sistema lê com a chave atual e, se falhar, com `CRM_SECRETS_KEY_PREVIOUS`; grava sempre com a atual. Por isso a troca não derruba nada de uma vez:

1. Gerar a chave nova: `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`.
2. Na Vercel: copiar o valor atual para `CRM_SECRETS_KEY_PREVIOUS`, colocar a nova em `CRM_SECRETS_KEY`, nova implantação.
3. Conferir que WhatsApp, IA e Clínica Total seguem funcionando.
4. Recifrar: cada credencial volta a ser cifrada com a chave nova quando é **salva de novo** na tela de Configurações (Canais, Assistente, Clínica Total). Não existe comando que recifre tudo. Quem usa verificação em duas etapas continua entrando enquanto a chave anterior estiver configurada; o operador pode remover a verificação (seção 2) e a pessoa ativa outra vez com a chave nova.
5. A chave dos alertas no celular (`web_push_keys`) não tem tela para recifrar. Ou a chave anterior fica configurada enquanto essa linha existir, ou o proprietário autoriza apagar a linha (o sistema cria outra e cada pessoa reativa os alertas no celular). Sem uma das duas coisas, os alertas no celular param.
6. Só depois de recifrar tudo, apagar `CRM_SECRETS_KEY_PREVIOUS`. Se alguma credencial ainda estiver com a chave velha, ela deixa de abrir e precisa ser cadastrada de novo.

Vazamento da chave: trocar na hora **e** pedir às clínicas que gerem de novo as credenciais externas (tokens da Meta, chave de IA), porque a cifra antiga deixou de proteger.

`SESSION_SECRET` é outra coisa: trocar encerra todas as sessões abertas e invalida os códigos de recuperação ainda não usados (o código é guardado como HMAC com esse segredo) e os contadores de tentativas. Avisar as pessoas para gerarem códigos novos em Configurações → Segurança.

## 7. Uma página parou de funcionar depois de uma atualização (política de scripts)

As páginas só executam scripts do próprio site e os que o sistema inicia com um código novo a cada visita (nonce). Se alguma tela deixar de reagir (botões sem efeito, tela só com o esqueleto) e o console do navegador mostrar "Executing inline script violates the following Content Security Policy", desligue só a regra de scripts, sem mexer no resto da proteção:

1. Na Vercel, em Settings → Environment Variables, crie `CRM_CSP_SCRIPT_RULE` com o valor `off` (Production).
2. Faça um novo deploy (variável nova só vale em deploy novo).
3. Avise o desenvolvimento com a página e a mensagem do console; depois de corrigido, apague a variável e faça novo deploy.

Com `off`, continuam valendo: sem plug-ins, sem base alterada, formulários só para o próprio site e sem enquadramento por outros sites.
