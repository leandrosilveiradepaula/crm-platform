# Ambiente hospedado de staging (QA online)

Este guia prepara um ambiente **novo e exclusivo da CRM Platform** para rodar o QA autenticado online: um projeto Supabase de staging e um projeto Vercel que publica apenas deployments de Preview. Nada aqui usa, lê ou altera o Supabase ou o Vercel do CRM Infodive.

O repositório já traz tudo o que é código: a workflow manual `.github/workflows/crm-staging-qa.yml`, a verificação de identidade do alvo `test/e2e/hosted-qa/check-staging-target.mjs`, a espera pelo deployment do SHA exato em `test/e2e/prepare-qa-preview.mjs` e a regra em `vercel.json` que impede deploy de produção a partir da `main`. As etapas abaixo são as que só o proprietário pode fazer, porque criam contas e recursos e envolvem segredos.

**Regra de segredos:** chaves, senhas e tokens vão direto para o GitHub (Settings → Secrets) ou para o Vercel (Environment Variables). Nunca colar no chat, em issues, PRs ou commits.

## O que a workflow faz quando você a dispara

1. Confere que a PR escolhida está aberta, é deste repositório e aponta para `main`.
2. Exige que o QA autenticado local (`CRM B4 real local authenticated QA`) já tenha passado no **mesmo SHA**. Sem isso, o staging não é tocado.
3. Confere que a URL do banco, a URL da API e a chave de serviço pertencem ao projeto Supabase aprovado (`CRM_STAGING_SUPABASE_PROJECT_REF`) e que ele não está na lista de projetos proibidos.
4. Aplica as migrations pendentes com `supabase db push` e confere que o número de migrations aplicadas é igual ao número de arquivos.
5. Na primeira execução, com o banco ainda vazio, roda o verificador de bootstrap (RLS, grants, funções `SECURITY DEFINER`) e grava os dados **sintéticos** das duas organizações de teste. Nas execuções seguintes, só aplica migrations novas.
6. Espera até 15 minutos o Vercel terminar o Preview daquele SHA, confere projeto, branch, SHA, estado `READY` e que **não** é produção.
7. Cria um bypass temporário da proteção do Vercel só para o job, cria ou rotaciona as quatro contas fictícias no Auth do staging, roda o smoke autenticado (quatro perfis, desktop e mobile, claro e escuro, WCAG) e revoga o bypass mesmo em caso de falha.
8. Publica apenas `results.json` (sem capturas, senhas ou cookies), guardado por 7 dias.

Como as contas de teste só existem no Supabase de staging, um login bem-sucedido também prova que o Preview está ligado ao banco certo.

## Passo 1. Criar o projeto Supabase de staging

1. Acesse https://supabase.com/dashboard e clique em **New project**. Se preferir separar ainda mais, crie antes uma organização nova (por exemplo "CRM Platform").
2. Nome sugerido: `crm-platform-staging`. Região: a mais próxima (por exemplo São Paulo). Plano **Free** basta para QA. Gere uma senha forte de banco e guarde-a num gerenciador de senhas, porque ela entra na URL do banco.
3. Não rode nada no SQL Editor e não crie usuários. A primeira execução da workflow exige banco e Auth vazios.
4. Em **Authentication → Sign In / Providers**, desative **Allow new users to sign up**. As contas de QA são criadas pela API administrativa, e cadastro público não deve ficar aberto.
5. Anote três informações (as duas últimas são secretas):
   - **Project ref**: os 20 caracteres em `https://<ref>.supabase.co`, visíveis em **Project Settings → General**. Não é segredo.
   - **URL do banco (session pooler)**: botão **Connect** no topo do painel → **Session pooler** → copie a URI, no formato `postgresql://postgres.<ref>:[SUA-SENHA]@aws-0-<regiao>.pooler.supabase.com:5432/postgres`, e troque `[SUA-SENHA]` pela senha do banco. Use o **session pooler** (porta 5432), porque os runners do GitHub não têm IPv6 e a porta 6543 (transaction) não serve para migrations.
   - **Chaves de API**: em **Project Settings → API Keys**, a chave pública (*publishable* `sb_publishable_…` ou a legada *anon*) e a chave secreta (*secret* `sb_secret_…` ou a legada *service_role*).

O plano Free pausa o projeto após um período sem uso. Se a workflow falhar por conexão, abra o painel e clique em **Restore project**.

## Passo 2. Criar o projeto Vercel de staging

1. Em https://vercel.com/new, importe o repositório `leandrosilveiradepaula/crm-platform` (autorize o app do Vercel no GitHub só para este repositório). Nome sugerido do projeto: `crm-platform-staging`. Framework: Next.js (detectado automaticamente). Não use o projeto Vercel do CRM Infodive.
2. Antes do primeiro deploy, abra **Environment Variables** e cadastre, marcando **somente Preview** (desmarque Production e Development):

   | Variável | Valor |
   | --- | --- |
   | `NEXT_PUBLIC_SUPABASE_URL` | `https://<ref>.supabase.co` do staging |
   | `NEXT_PUBLIC_SUPABASE_ANON_KEY` | chave pública do staging |
   | `SUPABASE_SERVICE_ROLE_KEY` | chave secreta do staging (marque como *Sensitive*) |
   | `SESSION_SECRET` | texto aleatório com 40+ caracteres, gerado por você (*Sensitive*) |

   Não cadastre `GEMINI_API_KEY`, `AZURE_*` nem outras integrações: elas ficam indisponíveis, como previsto. Deixar Production sem variáveis garante que um deploy de produção acidental não funcione.
3. O `vercel.json` do repositório desliga deploys automáticos da `main` (produção) e liga Preview para as demais branches. Em **Settings → Git**, confirme que a *Production Branch* é `main`; não faça deploy de produção manual.
4. Em **Settings → Deployment Protection**, mantenha **Vercel Authentication** ligada para Previews (padrão). Assim só você, logado no Vercel, abre os Previews. A workflow usa um bypass temporário próprio e o revoga ao final; não crie bypass manual.
5. Anote o **Project ID** (`prj_…`, em **Settings → General**) e o **Team ID** (`team_…`, em **Team Settings → General**). Não são segredos.
6. Crie um token em https://vercel.com/account/tokens com escopo **apenas o time do staging** e validade curta (por exemplo 90 dias). Ele permite ler deployments e criar o bypass temporário.

Se o primeiro deploy rodou antes de você cadastrar as variáveis, faça **Redeploy** do Preview ou envie um novo commit na branch, para o build usar as variáveis corretas.

## Passo 3. Cadastrar variáveis e segredos no GitHub

Em https://github.com/leandrosilveiradepaula/crm-platform/settings/variables/actions, aba **Variables**, crie as variáveis do repositório:

| Variável | Valor |
| --- | --- |
| `CRM_STAGING_SUPABASE_PROJECT_REF` | o project ref do staging |
| `CRM_STAGING_VERCEL_PROJECT_ID` | `prj_…` do projeto Vercel de staging |
| `CRM_STAGING_VERCEL_TEAM_ID` | `team_…` |
| `CRM_STAGING_VERCEL_TARGET` | `preview` (use `staging` só se tiver criado um ambiente customizado com esse nome no Vercel Pro) |
| `CRM_FORBIDDEN_SUPABASE_PROJECT_REFS` | opcional e recomendado: o project ref do Supabase do CRM Infodive. A workflow recusa qualquer ref desta lista |
| `CRM_STAGING_LANE` | `enabled`, **por último**, quando tudo acima estiver pronto |

Em https://github.com/leandrosilveiradepaula/crm-platform/settings/secrets/actions, aba **Secrets**, crie os segredos do repositório:

| Segredo | Valor |
| --- | --- |
| `CRM_STAGING_DB_URL` | a URI do session pooler com a senha do banco |
| `CRM_STAGING_SUPABASE_SERVICE_ROLE_KEY` | a chave secreta do staging (a mesma cadastrada no Vercel) |
| `CRM_STAGING_VERCEL_TOKEN` | o token do Vercel do passo 2 |

Segredos de repositório funcionam em qualquer plano do GitHub e não são entregues a PRs de forks. Só quem tem permissão de escrita no repositório consegue disparar a workflow.

## Passo 4. Rodar o QA online

1. Abra a PR que quer testar e confirme que o check **CRM B4 real local authenticated QA** está verde no último commit.
2. Confirme no Vercel que existe um Preview **Ready** para esse commit (o link aparece na própria PR).
3. Em https://github.com/leandrosilveiradepaula/crm-platform/actions/workflows/crm-staging-qa.yml, clique em **Run workflow**, informe o número da PR e mantenha **Aplicar migrations** marcado.
4. Resultado: os três jobs verdes significam migrations aplicadas, bootstrap verificado (na primeira vez) e smoke autenticado aprovado no Preview daquele SHA. O recibo fica no artefato `crm-staging-e2e-<SHA>`.

## Limites conhecidos

- O banco de staging é compartilhado entre execuções: as migrations de uma PR que ainda não foi aprovada ficam aplicadas. Se uma PR for abandonada depois de alterar o schema, o caminho seguro é recriar o projeto de staging (ou resetá-lo pelo painel) antes da próxima execução.
- As jornadas de produto com escrita (`run-product-journeys.mjs`) e as capturas de tela continuam somente no QA local descartável. O smoke hospedado é somente leitura.
- As senhas das contas de QA mudam a cada execução e nunca são mostradas. Para navegar você mesmo pelo Preview com login no CRM, é preciso uma decisão à parte (por exemplo, uma conta pessoal permitida pelo provisionador). Hoje o provisionador recusa qualquer usuário extra no Auth do staging.
- Os planos gratuitos do Supabase e do Vercel têm limites de uso e o Vercel Hobby é destinado a uso não comercial. Mudar de plano gera custo e é decisão do proprietário.
- A workflow do PR (`crm-b4-authenticated.yml`) continua desligada. Ela pede o ambiente protegido `crm-ui-qa` do GitHub, que em repositório privado exige GitHub Pro ou Team.
