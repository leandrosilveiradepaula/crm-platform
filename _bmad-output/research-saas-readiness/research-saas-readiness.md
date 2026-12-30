---
title: 'Pesquisa de código: prontidão para vender como SaaS'
type: codebase
ask: |-
  O sistema, como está hoje, está pronto para ser comercializado como software como serviço (SaaS) multiempresa? Conferir RLS, login, criação de usuários, independência entre empresas e o restante.
repository: 'crm-platform (checkout local)'
commit: '3b8ad42576d281755632c8bbf33caafbc049b78b'
branch: 'claude/after-waitlist-offer'
status: complete
validation: 'normal, sem verificadores independentes (nenhum sub-agente foi pedido)'
claims: {}
created: '2026-12-30'
updated: '2026-12-30'
---

# Pesquisa de código: prontidão para vender como SaaS

**Como ler.** A Parte 1 só relata fatos, cada um com a fonte (`arquivo:linha`, commit `3b8ad42`, ou consulta somente leitura no banco hospedado em 30/12/2026). A Parte 2 é a **avaliação** — opinião minha, separada dos fatos, com a lista de lacunas por gravidade.

**Limites desta pesquisa.** Fiz tudo sozinho, então a regra de isolamento do método (pesquisador que não conhece o objetivo) não valeu e nenhum verificador independente conferiu os fatos. Não fiz nenhuma requisição real contra o site nem usei credenciais: o que digo sobre "o que um usuário conseguiria fazer" vem de permissões e políticas lidas no banco, não de um teste de ataque. O banco hospedado foi lido, nunca alterado. A ferramenta `anchors` do método não reconheceu o formato de citação que usei (`arquivo:linha` sem símbolo e commit); por isso conferi à mão cada linha citada contra a leitura feita neste commit, e o registro `claims.md` guarda só os pontos principais.

**Veredito curto.** Hoje o produto serve para **uma clínica por vez, com implantação feita pelo operador**. Ele **não está pronto para vender como SaaS de autoatendimento**: faltam criação de empresa, planos e cobrança, recuperação de senha, e a prova de isolamento com duas empresas reais. A base de segurança do banco, porém, é boa.

---

# Parte 1 — Fatos

## 1. Login, sessão, recuperação de senha, MFA, limite de tentativas

- O login usa e-mail e senha do Supabase Auth (`src/app/login/actions.ts:24` `signInWithPassword`). Depois ele confere, no servidor, se existe um perfil ativo com organização (`actions.ts:42-52`); o `user_metadata`, que o usuário pode editar, nunca decide a organização (`actions.ts:39-40`).
- A sessão é um cookie criptografado (iron-session), `httpOnly`, `sameSite=lax`, `secure` em produção, com duração de 12 horas (`src/lib/session.ts:15`, `:22`). O middleware barra qualquer rota fora da lista pública (`src/middleware.ts:19-31`).
- A cada ação privilegiada o servidor relê o perfil no banco e exige `status = 'active'` e organização válida (`src/lib/auth-server.ts:41-55`); a sessão, sozinha, não autoriza. Um usuário arquivado perde o acesso na hora.
- Troca de senha existe e exige a senha atual (`src/app/(dashboard)/settings/password-actions.ts:12-35`). Ela não encerra outras sessões abertas (nenhuma chamada de encerramento nesse arquivo).
- **Não encontrei** no código: "esqueci minha senha" (busca por `resetPasswordForEmail` sem resultado), MFA/TOTP (busca sem resultado) e limite de tentativas de login. O único limite de taxa no código é o do chat do site (`src/services/WebChatService.ts:116`, `:142`).
- Consultor de segurança do Supabase (30/12/2026): proteção contra senhas vazadas **desligada** (aviso WARN `auth_leaked_password_protection`).

## 2. Criação de usuários, papéis e permissões

- Só se entra por convite: sem token válido o cadastro responde "Este sistema é exclusivo para convidados" (`src/app/login/actions.ts:89`). O convite é gasto antes de criar o usuário, então um segundo cadastro com o mesmo link para (`actions.ts:111-113`) e vale por prazo definido (`src/services/TeamService.ts`, constante `INVITATION_DAYS`).
- O perfil é criado pelo servidor com papel e organização vindos do convite verificado (`actions.ts:133-146`). O gatilho `handle_new_user` do banco cria perfil `vendedor` **sem organização** para quem se cadastra direto no Supabase; sem organização, `current_organization_id()` devolve nulo e as políticas não liberam nada (consulta ao banco, 30/12/2026).
- Papéis: `admin`, `manager`, `vendedor` (Recepção), `support`, `therapist`, `finance` (`src/lib/permission-matrix.ts`, `ROLE_PERMISSIONS`). A matriz é aplicada no servidor por `requirePermission` (`src/lib/server-authorization.ts`); o terapeuta só abre a própria agenda e o financeiro só as telas de cobrança (`auth-server.ts:50-57`).
- Quem gerencia usuários, convites e arquivamento tem trilha de auditoria (`src/lib/admin-audit.ts`, lista `ADMIN_EVENT_PERMISSIONS`).

## 3. Isolamento entre empresas no código

- O servidor acessa o banco **com a chave `service_role`**, que ignora o RLS; o próprio código avisa que o isolamento tem de ser feito à mão com `.eq('organization_id', …)` (`src/lib/supabase/admin.ts:3-8`).
- 118 arquivos usam esse cliente. Uma varredura por texto achou só 2 sem a palavra `organization_id`: a troca de senha (age pelo próprio usuário) e a assinatura pública de proposta (age por token). Isso é indício, não prova: a varredura não confere cada consulta.
- O cliente "do usuário" (com o login dele) existe em `src/lib/supabase/server.ts`, mas **nenhum arquivo o importa** (0 resultados). Na prática, o RLS por usuário não participa do caminho principal do aplicativo.
- Rotas públicas são uma lista fechada (`src/lib/public-routes.ts`): login, política de privacidade, webhooks, tarefas agendadas e links com token aleatório (proposta, portal, pesquisa, chat, painel de TV).
- Webhook do WhatsApp oficial: assinatura conferida com o segredo do aplicativo da própria organização (`src/app/api/webhooks/whatsapp/route.ts:51`). Webhook do Evolution: instância habilitada mais cabeçalho secreto (`src/app/api/webhooks/evolution/route.ts`, `EvolutionService.forWebhook`).
- Tarefas agendadas exigem `CRON_SECRET` de 16+ caracteres, comparado em tempo constante (`src/app/api/cron/appointment-reminders/route.ts:12-22`) e percorrem **todas** as organizações numa execução só (`SchedulingService.sendAllReminders`, `extendAllSeries`).
- Testes: 13 arquivos de teste citam acesso cruzado entre organizações; há `test/auth-tenant-boundary.test.ts` e `test/email-sync-tenant-rbac.test.ts`.

## 4. RLS e permissões no banco (hospedado, só leitura, 30/12/2026)

- 113 tabelas em `public`; **todas** com RLS ligada; 0 sem RLS.
- 0 tabelas com permissão para `anon`; 0 funções `SECURITY DEFINER` executáveis por `anon` ou `authenticated`.
- 112 das 113 têm `organization_id`; a exceção é `web_push_keys` (chaves do servidor, sem política).
- 83 políticas. As tabelas do CRM antigo têm uma política permissiva por organização **e uma política restritiva** `crm_verified_tenant_boundary` que força a organização do usuário em tudo (confirmei em `campaigns`, onde uma leitura de campanhas ativas existe, mas a restritiva a limita à própria organização).
- 70 tabelas com RLS e **sem política**: são as da clínica (agenda, financeiro, notas, conversas etc.); só `service_role` as acessa. O consultor do Supabase as lista como informação (`rls_enabled_no_policy`), sem aviso de gravidade.
- A função `crm_internal.current_organization_id()` lê a organização do perfil ativo do usuário, não do token (`SECURITY DEFINER`, `search_path` vazio). As políticas antigas que usam `auth.jwt()->>'organization_id'` ou `get_jwt_org_id()` apontam para a mesma função (a segunda) ou para uma alegação de token que o Supabase não preenche por padrão.
- Perfis: o usuário autenticado só pode alterar `avatar_url`, `dashboard_config`, `full_name`, `phone`, `theme_preference`, `updated_at`; não consegue mudar `role`, `status` ou `organization_id`.
- **Permissões amplas ao usuário autenticado:** em 32 tabelas ele tem INSERT/UPDATE/DELETE; em 36 tem também TRUNCATE, TRIGGER e REFERENCES. Exemplo: `leads` (onde ficam os pacientes) tem leitura, escrita e exclusão completas, limitadas só pela organização. `audit_logs` só leitura (mais TRUNCATE, que a API REST não expõe).
- Buckets de arquivos: 7, todos privados. Só o `invoices` tem política de storage (3), baseada em `auth.jwt()->>'organization_id'`; os demais não têm política e só o servidor os acessa.
- Teste de RLS real em PostgreSQL 16 descartável: `scripts/verify_crm_tenant_hardening_pg.py` (simula alegações falsificadas e acessos entre organizações), executado pelo workflow `crm-tenant-security-postgres.yml`; os scripts `test/database/verify_*_pg.py` cobrem as tabelas da clínica.
- O banco hospedado tem **1 organização e 1 perfil** (consulta: `count(distinct organization_id)`, `count(*)` em `profiles`). O isolamento entre duas empresas nunca foi exercido ali.

## 5. Como uma organização nasce e termina

- **Não existe tabela `organizations`**: a organização é um UUID que aparece em `profiles.organization_id` e nas demais tabelas; a única tabela com nome parecido é `organization_settings` (0 linhas no hospedado). Não encontrei no código nenhuma rotina que crie uma organização ou o primeiro administrador. A pesquisa por `from('organizations')` em `src` não tem resultado.
- Não existem tabelas de planos, assinaturas, limites de uso ou teste grátis (consulta por `organizations/tenants/plans/subscriptions`: 0). O estado de acesso é por usuário (`profiles.status`), não por empresa.
- Existe contagem mensal de mensagens do WhatsApp por organização (`src/services/WhatsAppUsageService.ts`), que serve de base para medir uso.
- LGPD por paciente: exportação e apagamento do paciente e do responsável existem e geram auditoria (`leads.data_export`, `leads.data_erase`, `leads.guardian_erase` em `src/lib/admin-audit.ts`). Não encontrei exportação ou exclusão da **empresa inteira**.
- Há política de privacidade pública (`src/app/privacidade/page.tsx`, 72 linhas). Não encontrei termos de uso.

## 6. Credenciais e integrações por empresa

- As credenciais que a organização salva (assistente de IA, canais de WhatsApp e Evolution, Clínica Total e chaves dos alertas da agenda; usam `sealSecret` em `ServiceAgentLlmService`, `ChannelConnectionService`, `ClinicaTotalService` e `AgendaAlertService`) são cifradas com AES-256-GCM e uma chave mestra única, `CRM_SECRETS_KEY` (`src/lib/secret-box.ts:3-6`). Trocar a chave exige salvar tudo de novo (`.env.example`).
- Pix: chave e conta ficam por organização nas tabelas de Pix (somente servidor).
- A chave da IA do Google (`GEMINI_API_KEY`) é **uma só para o sistema** (`src/app/api/gemini/enrich/route.ts:12`, `src/app/api/customers/import/route.ts:5`); as rotas do Gemini não têm cota por organização.
- O aplicativo do Microsoft 365 (`AZURE_CLIENT_ID`) também é do sistema.

## 7. Marca e configuração por empresa

- Logo, cores, vocabulário e perfil de clínica ficam em `app_settings` por organização (`src/services/SettingsService.ts:53`; `src/app/(dashboard)/settings/actions.ts`); o PDF de proposta usa as cores da organização (`src/app/api/proposals/generate-pdf/route.ts`). Ícone do aplicativo instalável por organização (`src/app/app-icon/[org]/[size]/route.tsx`).

## 8. Proteções de operação

- Cabeçalhos: `X-Content-Type-Options`, `Referrer-Policy`, `Permissions-Policy`, `X-Frame-Options: DENY` e `frame-ancestors 'none'` (`next.config.ts`). **Não há** HSTS nem Content-Security-Policy completa configurados no repositório.
- Sem ferramenta de monitoramento de erros ou métricas nas dependências (busca por Sentry, Datadog, PostHog, OpenTelemetry em `package.json`: 0). As falhas das tarefas agendadas são engolidas por `.catch(() => 0)` e só viram contagem (`src/app/api/cron/appointment-reminders/route.ts`).
- Sem varredura automática de dependências ou segredos nos workflows (busca por Dependabot, CodeQL, gitleaks, `npm audit`: 0 em `.github`).
- Trilha de auditoria para ações administrativas e financeiras (`audit_logs` com 39 linhas no hospedado).
- Backup: o próprio repositório registra que o Supabase gratuito não tem backup automático nem recuperação pontual (`docs/CRM_SECURITY_HARDENING_20261026.md:14`, `:33`).

## 9. Ambientes, migrations, CI, hospedagem

- 157 arquivos de migration; replay completo num banco novo é verificado na CI (`scripts/verify_platform_bootstrap.sql`: RLS em tudo, sem `anon`, `SECURITY DEFINER` com `search_path`, banco vazio).
- A CI principal roda tipos, testes, build, geração de PDFs, navegação da agenda e acessibilidade (`.github/workflows/crm-validation.yml`); há workflows de PostgreSQL para Pix/OFX e isolamento (`crm-pix-ofx-postgres.yml`, `crm-tenant-security-postgres.yml`).
- A pista de QA autenticada no ambiente hospedado está **desligada** até existir um ambiente de QA próprio (`.github/workflows/crm-b4-authenticated.yml`, cabeçalho).
- Existe **um** projeto Supabase hospedado (`crm-homologacao`, ambiente listado como produção pela CLI) e uma implantação na Vercel; migrations são aplicadas direto nele depois do merge.
- Tarefas agendadas na Vercel: quatro, diárias, execução de até 120 s (`vercel.json`, `maxDuration` nas rotas). A rota `agenda-alerts` é pública por segredo, mas **não está** na lista de tarefas do `vercel.json`.
- Decisão do dono (30/12/2026): planos pagos do Supabase e da Vercel só na comercialização, porque o Supabase gratuito não tem backup automático e o Hobby da Vercel não permite uso comercial.

## 10. Testes

- 173 arquivos em `test/`, 97 deles citam organização. Isolamento entre empresas é testado em PostgreSQL real para as tabelas do CRM antigo, e em testes de unidade com banco simulado para a clínica. Não encontrei teste que percorra todas as consultas do servidor e falhe se uma não filtrar por organização.

---

# Parte 2 — Avaliação (minha opinião, separada dos fatos)

## O que já está bem para um SaaS

- RLS ligada em 113 de 113 tabelas, nenhuma permissão para `anon`, política restritiva de organização e perfil que não deixa o usuário se promover.
- Autorização falha fechada: perfil relido no banco a cada ação, convite de uso único, papel e organização nunca vindos do navegador.
- Dados da clínica só pelo servidor; arquivos em buckets privados.
- Webhooks e tarefas agendadas autenticados por empresa e por segredo; credenciais de terceiros cifradas.
- Trilha de auditoria, exportação e apagamento por paciente, contagem de mensagens por empresa.
- CI com replay de migrations e teste de RLS em PostgreSQL real.

## Lacunas, por gravidade

### Bloqueiam a venda como SaaS

| # | Lacuna | Evidência |
|---|---|---|
| B1 | **Não há como criar uma empresa.** Sem tabela de organizações, sem cadastro, sem rotina do primeiro administrador. Cada cliente novo exige SQL manual do operador. | §5; consulta: 1 organização |
| B2 | **Sem planos, cobrança, limites, teste grátis, suspensão e cancelamento por empresa.** O acesso é só por usuário. A IA do Google é uma chave comum, sem cota. | §5, §6 |
| B3 | **Sem "esqueci minha senha".** Quem perde a senha depende do operador. | §1 |
| B4 | **Isolamento entre empresas sem prova com duas empresas.** O caminho principal usa `service_role`, então uma única consulta sem filtro vaza dados entre clientes, e o RLS não pega. A varredura por texto é indício, e o banco tem 1 empresa. Falta um teste que percorra as consultas e um ensaio com duas empresas reais. | §3, §4 |
| B5 | **Hospedagem sem backup e sem licença comercial** (Supabase gratuito e Vercel Hobby). Decidido por você para a comercialização; entra aqui porque é pré-requisito formal da venda. | §8, §9 |
| B6 | **Lado jurídico da empresa cliente:** sem termos de uso, sem contrato de operador de dados (LGPD), sem exportação nem exclusão da empresa inteira ao cancelar. É trabalho em parte jurídico, não só de código. | §5 |

### Importantes (resolver antes ou logo depois do primeiro cliente)

| # | Lacuna | Evidência |
|---|---|---|
| I1 | **Papéis só valem nas telas e ações do servidor.** O banco deixa o usuário autenticado ler e alterar `leads` (pacientes) e outras tabelas do CRM antigo, inclusive terapeuta e financeiro, usando a chave pública e o próprio login numa chamada direta. Como o aplicativo não usa esse acesso, dá para revogá-lo, como já foi feito nas tabelas da clínica. Não testei a chamada; a conclusão vem das permissões e políticas. | §4 |
| I2 | **MFA ausente** (dados de saúde) e **sem limite de tentativas de login** próprio; proteção contra senha vazada desligada. | §1 |
| I3 | **Sem monitoramento nem alerta ao operador.** Falhas de tarefas agendadas somem; ninguém é avisado de erro de produção. | §8 |
| I4 | **Tarefas agendadas percorrem todas as empresas numa execução de 120 s**, diária. Com muitas empresas, estoura o tempo; `agenda-alerts` nem está agendada. | §3, §9 |
| I5 | **Sem varredura de dependências e segredos** (Dependabot, CodeQL, gitleaks). Mais relevante com o repositório público. | §8 |
| I6 | **Um só ambiente hospedado**, sem separação entre homologação e produção; a pista de QA autenticado está desligada. | §9 |
| I7 | **Chave mestra única de cifra** sem rotação automática. | §6 |
| I8 | **Sessões não são encerradas à troca de senha** e não há revogação central (cookie sem estado, 12 h). O arquivamento do usuário, porém, vale na hora. | §1 |
| I9 | **HSTS e CSP completa** não configurados no repositório. | §8 |

### Podem esperar

- Painel do operador (criar empresa, ver uso, suspender) e relatório de uso por empresa, sobre a contagem de mensagens que já existe.
- Domínio próprio por empresa, assistente de implantação com padrões da clínica, SSO.
- Página de status, canal de suporte e acordos de nível de serviço.
- Revisão periódica de permissões do banco e teste automático que falhe quando uma tabela nova nascer com permissões amplas.

## Ordem sugerida

1. **Isolamento e permissões (rápido e barato):** revogar do usuário autenticado o acesso direto às tabelas do CRM antigo (I1), escrever o teste que varre as consultas do servidor (B4), ligar varredura de dependências e segredos (I5) e agendar `agenda-alerts` (I4).
2. **Entrada de empresas:** tabela de organizações, rotina que cria empresa e primeiro administrador, painel mínimo do operador (B1), mais "esqueci minha senha" e limite de tentativas (B3, I2).
3. **Plano e cobrança:** planos, limites por empresa (usuários, mensagens, IA), suspensão e cancelamento com exportação (B2, B6).
4. **Operação:** monitoramento, ambiente de homologação separado, backup e planos pagos (I3, I6, B5), MFA.
5. **Jurídico:** termos de uso, contrato de operador de dados, política de privacidade revisada (B6).

## O que não foi verificado

- Nenhuma chamada real à API do Supabase com um login de perfil restrito (I1 é inferência por permissões).
- Se o Supabase Auth do projeto tem limite de tentativas e confirmação de e-mail ligados (configuração do painel, que não consultei).
- Cada uma das 118 ocorrências de acesso com `service_role` quanto ao filtro por organização.
- Desempenho e custo com muitas empresas.

## Seguimento

O passo 1 da ordem sugerida (I1, I4, I5 e parte de B4) está em [plan-saas-hardening-step-1.md](../plan-saas-hardening-step-1.md): permissões do banco, varredura das consultas, varreduras de dependências e segredos e agendamento de `agenda-alerts`. A varredura das consultas revisou uma a uma as 56 chamadas sem filtro visível de organização (de 936) e não achou vazamento; isso reduz, mas não elimina, a lacuna B4 (falta o ensaio com duas empresas reais).

O passo 2 (B1 parcial, B3, I2, I8) está implementado na branch `claude/saas-onboarding`; ver [CRM_SECURITY_HARDENING_20261026.md](../../docs/CRM_SECURITY_HARDENING_20261026.md), seção 7. Seguem em aberto planos, cobrança e limites (B2), exportação e exclusão por empresa (B6), isolamento provado com duas empresas (B4), MFA e demais itens.

O passo 3 (B2, parte de B6: planos, limites, teste, encerramento, exportação) está implementado na branch `claude/saas-plans-limits`; ver [CRM_SECURITY_HARDENING_20261026.md](../../docs/CRM_SECURITY_HARDENING_20261026.md), seção 8. Seguem em aberto cobrança de fato (sem gateway), exclusão com política de retenção, isolamento provado com duas empresas (B4), monitoramento, homologação, backup, MFA e os documentos jurídicos.

O passo 4 limitado ao que não custa nada (I2 duas etapas, I3 visibilidade das rotinas e site fora do ar, I7 roteiro de troca de chave, I9 HSTS e parte da CSP, roteiros de homologação e backup) está implementado na branch `claude/saas-ops-mfa-headers`; ver [CRM_SECURITY_HARDENING_20261026.md](../../docs/CRM_SECURITY_HARDENING_20261026.md), seção 9. Seguem em aberto, por dependerem do proprietário ou de custo: ambiente de homologação criado, backup automático e planos pagos (B5, I6), proteção contra senha vazada (configuração do Supabase Auth), isolamento provado com duas empresas (B4), documentos jurídicos (B6) e dependências vulneráveis.

Passos 5 e 6 (B6 jurídico e dependências vulneráveis): minutas em [docs/legal](../../docs/legal/README.md), aguardando advogado, e vulnerabilidades de produção zeradas; ver [CRM_SECURITY_HARDENING_20261026.md](../../docs/CRM_SECURITY_HARDENING_20261026.md), seção 10. Seguem em aberto: ambiente de homologação, backup e planos pagos, proteção contra senha vazada, isolamento provado com duas empresas, revisão e publicação dos documentos jurídicos, ferramentas de teste vulneráveis (só desenvolvimento).

O isolamento provado com duas empresas (B4) está em [CRM_SECURITY_HARDENING_20261026.md](../../docs/CRM_SECURITY_HARDENING_20261026.md), seção 11: 597 métodos de serviço chamados como empresa A com ids da empresa B, sem vazamento nem alteração; o teste detectou os dois vazamentos plantados. Segue sem cobertura de rotas públicas por token, webhooks, armazenamento e Auth.
