# CRM Infodive — plano de contenção e hardening da identidade (26/10/2026)

**Status: CANDIDATO EM PR. Não aplicado no Supabase de produção.**

**Escopo único:** corrigir autorização do banco do CRM para permitir a futura integração segura do Service Desk e retornar à certificação da AI Product Factory. Não ampliar o CRM com novas funcionalidades nesta etapa.

## 1. Evidências reais, sem consultar dados de clientes

- Supabase CRM `mpmhmjepmmpxbsmekldf`, projeto `main / PRODUCTION`, `ACTIVE_HEALTHY` no último preflight.
- `public`: 44 tabelas; **8 sem RLS**. Advisors Supabase confirmam políticas criadas em parte delas, mas desativadas. Há permissões anônimas diretas em tabelas com informações de negócio.
- **25 políticas de 21 tabelas** usam JWT `user_metadata` como origem do `organization_id` (editável pelo usuário). Outras permissivas (`USING true`, `auth.role()=authenticated`) permitem contornar isolamento se não houver limite obrigatório AND.
- `profiles` é a fonte de identidade do CRM, mas há pelo menos um perfil ativo sem organização. Há divergência entre ao menos um `auth.users.raw_user_meta_data` e `profiles`; não atribuir organização por palpite nem usar metadata para sanar divergência.
- Repositório `main`: 72 arquivos SQL de migrations; o Supabase registra 55 versões, com diferenças pós-`20260310142000`. Algumas tabelas/colunas mais novas já existem: isso exige **reconciliação, não execução em massa**.
- Supabase Free: o dashboard não lista backups automáticos para este projeto. **Não iniciar DDL sem cópia de segurança verificável, plano de restauração e autorização humana.**

## 2. Alterações contidas na PR

A migration `20261026204500_crm_authoritative_tenant_rls.sql` executa tudo em uma transação com `lock_timeout` e `statement_timeout`:

1. Helper privado `crm_internal.current_organization_id()`: `SECURITY DEFINER`, `search_path` vazio, escopo apenas `auth.uid()` + perfil `active` e organização válida. Sem endpoints que retornem informações de outros usuários.
2. Compatibilidade: `public.get_jwt_org_id()` e trigger `set_organization_id()` passam a usar essa fonte; escrita sem organização autorizada é negada; serviço privilegiado deve enviar organização explicitamente.
3. Remoção das políticas que dependem de `user_metadata` e substituição por políticas próprias de tenant; para **todas** as tabelas com coluna `organization_id uuid`, política `AS RESTRICTIVE` exige organização do perfil em toda operação. Políticas antigas `true` que fariam OR-bypass são removidas.
4. Todas as tabelas `public` com RLS habilitado ao final; `profiles` com acesso restrito ao próprio tenant, atualização autenticada apenas de campos de apresentação (sem alterar role/status/org); `proposal_versions` e `automation_logs` somente leitura através de pai pertencente ao tenant.
5. Revogação de acesso direto anônimo às tabelas e de acesso `authenticated` a dados privilegiados/sem relação segura de tenant.
6. RPCs `SECURITY DEFINER` historicamente executáveis por `anon`/`authenticated` são restringidas a chamadas `service_role` do BFF, salvo os helpers/triggers que precisam do `authenticated` ou do `supabase_auth_admin`. Novas funções definer não reconhecidas bloqueiam toda a transação. O `search_path` das rotinas privilegiadas fica fixado em `pg_catalog, public, extensions, pg_temp` (schema temporário por último), evitando resolução com caminho mutável e preservando funções criptográficas em `extensions`. A consulta real identificou 10 funções `SECURITY DEFINER` no schema `public`, incluindo operações públicas de proposta/assinatura: a proteção das tabelas não seria suficiente sem essa revogação. Rotas públicas de propostas continuam atendidas pelo BFF Next.js com token/cliente exclusivamente server-side. Não há backfill, limpeza, alteração de clientes nem inferência de organização.

A aplicação usa `service_role` no servidor e **não** altera o login Supabase Auth por senha. O login passa a consultar somente `profiles` ativa/organização; o contexto privilegiado é revalidado por request, sem confiar em organização antiga da Iron Session ou no cabeçalho de usuário desacompanhado de sessão.

## 3. Antes de aplicar: gates operacionais

1. Validar a PR e seus checks no **SHA final**: `CRM validation` (TypeScript/test/build) e `CRM tenant isolation PostgreSQL 16` (SQL real com permissões e multitenancy sintético), sem falsas aprovações.
2. Inventariar migrations aplicadas vs repositório. **Não executar as 17 faltantes automaticamente.** Avaliar os campos/policies atuais, inclusive backfills e triggers que podem já existir fora do histórico.
3. Fazer **backup completo e verificável** do PostgreSQL, Auth, objetos Storage e configurações importantes; comprovar restauração em ambiente isolado. Supabase Free não fornece PITR; confirmar estratégia antes da janela.

   Executar o procedimento de backup **na máquina do operador**, com credencial PostgreSQL válida armazenada apenas em variáveis/gerenciador de segredos locais; **nunca** copiar senha, DSN, dumps ou perfis para issue, PR, navegador ou chat. Referência oficial: https://supabase.com/docs/guides/platform/migrating-within-supabase/backup-restore . Exemplo orientativo para Supabase CLI recente (consultar `supabase db dump --help` da versão realmente instalada):

   ```bash
   # CRM_DATABASE_URL é uma DSN privada injetada localmente, sem eco em terminal.
   supabase db dump --db-url "$CRM_DATABASE_URL" -f crm_roles.sql --role-only
   supabase db dump --db-url "$CRM_DATABASE_URL" -f crm_schema.sql
   supabase db dump --db-url "$CRM_DATABASE_URL" -f crm_data.sql --data-only --use-copy
   ```

   **Limite importante da CLI:** `supabase db dump` **exclui os schemas gerenciados `auth` e `storage` por padrão**, conforme [referência oficial](https://supabase.com/docs/reference/cli/supabase-db-dump). Esses três arquivos **não são backup integral do projeto**: complementar, em procedimento controlado e separado, a salvaguarda/restauração dos usuários e identidades de Auth (incluindo hashes de senha e sua relação com `public.profiles`) e dos objetos físicos de Storage. Consultar também [migração de Auth users](https://supabase.com/docs/guides/troubleshooting/migrating-auth-users-between-projects). Não assumir que restaurar `public.profiles` restaura automaticamente `auth.users`.

   **Não considerar backup concluído por arquivos existentes:** verificar integridade/restauração em PostgreSQL isolado, compatibilidade de versão, perfis/identidades/Auth e exportação independente de objetos Storage, e registrar apenas recibo não sensível (tamanho/sha256/data), nunca os arquivos. Plano Free não substitui backup do operador nem fornece PITR.

4. Informar ao proprietário que o perfil ativo sem `organization_id` será negado até correção administrativa autorizada. A migration não alterará esse registro.
5. Planejar janela curta de manutenção e autorização humana **separada** para aplicar SQL no **Supabase CRM**. `main` do GitHub dispara publicação de produção: merge humano apenas. A ordem preferida é proteção do banco na janela seguida da publicação do código de autenticação, sem deixar intervalos longos em versões incompatíveis.
6. Exigir Preview autenticado real da navegação que depende de sessão e smoke de rotas públicas em ambiente autorizado; CI/teste PG isolado não substitui validação de produção/Preview.

## 4. Depois da migration: verificação, não presunção

Consultar **somente** metadados e confirmar:
- 0 tabelas públicas com RLS desabilitado;
- 0 políticas que usam `user_metadata`;
- 0 permissões diretas de SELECT para `anon` nas tabelas públicas do CRM;
- política `crm_verified_tenant_boundary` para cada tabela com `organization_id uuid`;
- `crm_internal.current_organization_id` em schema não exposto, `SECURITY DEFINER` com `search_path` vazio e EXECUTE restrito;
- JWT adulterado de teste não habilita acesso cross-tenant **no PostgreSQL descartável**, sem testar dados reais;
- Supabase security advisor reexecutado e classificar todos os alertas remanescentes antes de declarar encerramento;
- smoke funcional, autorização admin/operador, expiração/revogação de sessão e tokens públicos em Preview legítimo.

**A implementação de RLS não equivale ao encerramento de toda a segurança do CRM.** A issue #22 de RBAC nas Server Actions privilegiadas continua aberta, mesmo após os testes PG/CI. Não liberar Salesforce/Service Desk com base apenas nesta migration.

**Não há rollback automático para policies abertas.** Se houver erro, a transação aborta integralmente. Uma falha funcional após aplicação exige plano de forward-fix seguro e gate humano; não reabrir acesso anônimo nem desabilitar RLS para "restaurar" funcionamento.

## 5. Limites e trabalho residual

- Não consultar/copiar linhas ou credenciais de clientes para testes.
- Não instalar o Service Desk Vite no CRM nem importar suas migrations de `tenant_id` para um schema incompatível.
- A correção de RLS/identidade **não implementa todo RBAC server-side** das Server Actions; acompanhar [CRM #22](https://github.com/leandrosilveiradepaula/crm-infodive/issues/22). Mesmo com Supabase advisor sem erro, ações que usam o cliente `service_role` precisam controle de permissão explícito.
- Retornar à Factory após fechar os gates de segurança do banco e registrar evidência na [Factory #713](https://github.com/leandrosilveiradepaula/ai-product-factory/issues/713).

## 6. Prontidão para SaaS, passo 1 (30/12/2026)

Origem: [pesquisa de prontidão](../_bmad-output/research-saas-readiness/research-saas-readiness.md). O aplicativo acessa o banco só pelo `service_role` e nunca usa o cliente do usuário em tabelas; ainda assim o papel `authenticated` mantinha leitura e escrita em 32 tabelas do CRM antigo (os pacientes ficam em `leads`).

- **Migration `20270211000000`:** retira de `authenticated` e de `anon` todo privilégio de tabela e de sequência no schema `public` e muda os privilégios padrão para que tabela nova já nasça fechada. O RLS continua ligado como segunda barreira. O navegador só usa a chave pública para o envio assinado de anexo, que não passa por tabela.
- **Prova no banco:** `test/database/verify_authenticated_access_pg.py` roda depois do replay completo (workflow `crm-pix-ofx-postgres.yml`) e confere: nenhum privilégio de tabela, coluna ou sequência para os dois papéis, erro de permissão ao ler `leads`, tabela criada depois sem acesso, e o `service_role` intacto.
- **Varredura das consultas:** `test/tenant-query-scan.test.ts` lê cada `.from()` e `.rpc()` dos 118 arquivos que usam o `service_role` e falha quando uma consulta não cita a organização. Das 936 consultas, 21 estão numa lista de exceções com o motivo escrito (perfil do próprio usuário, tabelas globais, links com token, tarefa que percorre todas as empresas). Nenhuma falha real foi encontrada. É uma rede textual: pega filtro esquecido, não filtro errado.
- **Varreduras de segurança:** `.github/dependabot.yml` (atualizações semanais agrupadas) e `.github/workflows/crm-security-scans.yml` (`npm audit`, gitleaks e CodeQL), todas só informativas, sem bloquear a validação nem o merge. O primeiro `npm audit` aponta 5 vulnerabilidades altas e 1 moderada em dependências de produção (`exceljs`, `pptxgenjs` e derivadas); a correção pede troca de versão maior e fica para um bloco próprio.
- **Alertas da agenda:** `agenda-alerts` entrou no `vercel.json` uma vez por dia (limite do plano Hobby). A rota foi pensada para rodar a cada poucos minutos; para alertas em tempo quase real é preciso um agendador mais frequente (por exemplo `pg_cron` ou GitHub Actions), decisão que depende do plano de hospedagem.

## 7. Prontidão para SaaS, passo 2 (30/12/2026)

Origem: passo 2 da [ordem sugerida](../_bmad-output/research-saas-readiness/research-saas-readiness.md). Migration `20270212000000` (aditiva, só `service_role`).

- **Empresas como linha:** tabela `organizations` (nome, `active`/`suspended`, motivo), preenchida a partir de perfis e convites já existentes. Não há chave estrangeira de `profiles`/`invitations`: uma empresa sem linha conta como ativa. Empresa suspensa não entra (mensagem própria depois da senha certa) e `requireSessionContext` recusa as sessões abertas (cache de 15 s).
- **Criação sem cadastro público:** script do operador (`scripts/provision-organization.mjs`, [guia](OPERATOR_GUIDE_ORGANIZATIONS.md)). Convite do primeiro administrador sem `invited_by`.
- **Recuperação de senha sem e-mail:** o administrador (ou o operador) gera um link de uso único e 24 h; o token é guardado só como SHA-256; página pública `/redefinir-senha/<token>`; o resgate "reserva" o link antes de trocar a senha e o devolve se a senha for recusada. Redefinir ou trocar a própria senha grava `profiles.session_not_before` e derruba as sessões anteriores. Auditoria `users.password_link`.
- **Limite de tentativas:** tabela `auth_attempts` + funções `register_auth_failure`/`auth_locked_until` (atômicas), chaves por HMAC com `SESSION_SECRET`. Login por e-mail (5/15 min) e por endereço (20/15 min), link de senha e convite (10/15 min). Se o contador falhar, o login continua (falha aberta, para não travar a clínica).
- **Provas:** testes de serviço e de ação (`auth-guard`, `login-guard`, `password-reset`, `organizations`, `provisioning-script`), varredura de consultas atualizada e `test/database/verify_organizations_pg.py` no workflow do PostgreSQL.
- **Limites conhecidos:** o link é entregue à mão (não há envio de e-mail; a configuração do Supabase Auth não foi tocada); empresa suspensa ainda recebe mensagens disparadas por rotinas (lembretes, alertas) até essas rotinas passarem a ignorá-la; o endereço do cliente vem dos cabeçalhos da Vercel; a varredura é textual.

## 8. Prontidão para SaaS, passo 3 (30/12/2026)

Origem: passo 3 da [ordem sugerida](../_bmad-output/research-saas-readiness/research-saas-readiness.md) (B2 e parte de B6). Migration `20270213000000` (aditiva, só `service_role`). Plano do bloco: [plan-saas-plans-limits-export.md](../_bmad-output/plan-saas-plans-limits-export.md).

- **Planos e assinatura:** tabelas `plans` (limites de pessoas, mensagens de WhatsApp por mês e usos de IA por mês; vazio = sem limite) e `organization_subscriptions` (plano, teste, status `trial`/`active`/`canceled`, período). Sem preço e sem cobrança no sistema: o operador registra (`scripts/provision-organization.mjs`, [guia](OPERATOR_GUIDE_ORGANIZATIONS.md)). Clínica sem assinatura não tem limites.
- **Acesso:** `OrganizationService.access` devolve `suspended`, `trial_ended` ou `canceled` além de `ok`; as três recusas usam o mesmo caminho (login com mensagem própria e sessão aberta recusada em até 15 s). O fim do período pago **não** bloqueia sozinho.
- **Limites:** `consume_usage` (atômica, mês de `America/Sao_Paulo`) conta antes de usar e devolve a unidade se o envio falhar. Pessoas: convite, reativação e cadastro por convite. WhatsApp: os três envios reais de `WhatsAppService` (simulado e chat do site não contam). IA: `reply`, `readPixReceipt`, `readReferral`, transcrição e as rotas que gastam a chave Gemini da plataforma. Contador fora do ar deixa a ação passar (falha aberta). A clínica vê plano e uso, só leitura, em Configurações → Equipe.
- **Exportação:** `export_catalog()` e `export_table_page()` (só `service_role`) listam toda tabela com `organization_id` e deixam de fora as colunas com nome de segredo e as tabelas de plataforma; o comando `export` grava um JSON por tabela. A exclusão é procedimento escrito, sem código: [ORGANIZATION_DATA_EXPORT_AND_ERASURE.md](ORGANIZATION_DATA_EXPORT_AND_ERASURE.md).
- **Provas:** `test/subscription.test.ts`, `plan-limits.test.ts`, `billing-script.test.ts`, ampliações de `login-guard.test.ts`, `test/database/verify_plans_usage_export_pg.py` (inclui 30 chamadas concorrentes que não passam do limite, catálogo comparado com `information_schema` e segredos fora da página exportada) e `test/e2e/run-plan-usage-component.mjs` (conteúdo, temas, tamanhos e axe A/AA).
- **Limites conhecidos:** a rotina de e-mail antiga (`/api/email/sync`) chama a IA da plataforma sem contar; a exportação não leva arquivos dos buckets; o operador, não a clínica, pede a exportação; a coluna `current_period_ends_at` é só informativa; contagem de IA não separa o custo de cada chamada.

## 9. Prontidão para SaaS, passo 4 (30/12/2026)

Origem: passo 4 da [ordem sugerida](../_bmad-output/research-saas-readiness/research-saas-readiness.md) (I2, I3, I7, I9 e roteiros de I6/B5), limitado ao que não custa nada nem cria infraestrutura. Migration `20270214000000` (aditiva, só `service_role`). Plano do bloco: [plan-saas-ops-mfa-headers.md](../_bmad-output/plan-saas-ops-mfa-headers.md).

- **Rotinas agendadas visíveis:** `cron_runs` recebe uma linha por execução (`ok`, `partial` ou `failed`, contagens, erro curto sem e-mail nem número longo). As etapas que antes eram engolidas em `appointment-reminders` agora marcam a execução como `partial` e dizem qual falhou; a resposta HTTP não mudou. Visão do operador: `ops-status` e `GET /api/ops/status` (segredo das rotinas). `GET /api/health` (pública, sem dados) responde 200/503, e `uptime-check.yml` a chama a cada 30 minutos; falha vira e-mail do GitHub.
- **Duas etapas (TOTP):** implementação própria do RFC 6238 (`src/lib/totp.ts`, vetores do RFC nos testes), sem mexer no Supabase Auth. Opcional por pessoa; a clínica pode exigir (`organizations.require_mfa`, evento auditado `mfa.policy`). O segredo é cifrado com `CRM_SECRETS_KEY`; os 8 códigos de recuperação ficam só como HMAC e valem uma vez; o código do aplicativo vale uma vez por passo de 30 s (`last_step` avança de forma atômica). No login, a senha certa não abre sessão: um cookie selado de 5 minutos guarda o estado até o código ser aceito, com o mesmo limite de tentativas (5 por pessoa e 20 por endereço em 15 minutos). Quando a clínica exige e a pessoa ainda não ativou, a ativação faz parte do login. Falha fechada: sem leitura do estado, ou sem a chave quando a clínica exige, o login é recusado. Ligar e desligar pedem a senha de novo e um código.
- **Cabeçalhos:** `Strict-Transport-Security: max-age=31536000` (sem `includeSubDomains` nem preload) e a parte segura da CSP (`object-src 'none'`, `base-uri 'self'`, `form-action 'self'`, `frame-ancestors`). Sem `script-src`/`style-src`: o framework escreve scripts inline e uma regra assim quebraria as telas sem um esquema de nonce, que fica para depois. O chat do site continua embutível (`frame-ancestors *`).
- **Roteiros (nada executado):** [OPERATIONS_RUNBOOKS.md](OPERATIONS_RUNBOOKS.md) — homologação, backup e restauração, lista da passagem para planos pagos e troca da chave de cifra (`CRM_SECRETS_KEY_PREVIOUS` permite trocar sem derrubar as credenciais salvas).
- **Provas:** `test/totp.test.ts`, `mfa-service.test.ts`, `mfa-login.test.ts`, `mfa-actions.test.ts`, `operations-visibility.test.ts`, `operations-script.test.ts`, `security-headers.test.ts`, `test/database/verify_operations_mfa_pg.py` e `test/e2e/run-mfa-component.mjs` (cartão e passo do login, temas, tamanhos, axe A/AA).
- **Limites conhecidos:** quem sabe só a senha pode ativar o próprio aplicativo antes da pessoa de verdade, quando a clínica passa a exigir e ela ainda não ativou (o `mfa-reset` do operador desfaz); sessões já abertas não pedem o código ao ligar a exigência (valem até 12 h); `changeOwnPassword` ainda não tem limite próprio de tentativas; trocar `SESSION_SECRET` invalida os códigos de recuperação; a chave dos alertas no celular não tem como ser recifrada pela tela; o uptime check é de um ponto só e a cada 30 minutos; ambiente de homologação, backup automático, plano pago e proteção contra senha vazada seguem dependendo do proprietário; CSP completa (scripts e estilos) fica para um bloco com nonce.

## 10. Prontidão para SaaS, passos 5 e 6 (30/12/2026)

- **Documentos jurídicos (minutas, não publicadas):** [docs/legal/](legal/README.md) — contrato de uso, contrato de operador de dados (LGPD art. 39, com anexos de dados, medidas e suboperadores), revisão da política de privacidade pública, política de retenção, plano de incidentes e a lista de perguntas ao advogado. Os fatos técnicos vêm do código; as cláusulas e os prazos legais ficam marcados para o advogado confirmar. Achado ao escrever: a senha do portal do plano de saúde do paciente é guardada em texto (decisão do proprietário de 24/12/2026, migration `20270126000000`); o contrato diz isso e pede a decisão do advogado.
- **Dependências:** `npm audit --omit=dev` passou de 6 vulnerabilidades (5 altas, 1 moderada) para 0. `es-toolkit` subiu pela atualização compatível (1.54.0). `unzipper` (0.12.5) e `uuid` (11.1.1) são forçados por `overrides` só dentro de `exceljs`, e `image-size` (2.4.0) só dentro de `pptxgenjs`; as duas bibliotecas não têm versão nova que corrija sozinha. O `unzipper` novo carrega o SDK da AWS num `require` opcional (só para arquivos no S3, que o sistema não usa) e o empacotador reclamava; por isso `next.config.ts` marca `unzipper` em `serverExternalPackages`. Conferido: leitura e escrita de planilha (inclusive leitura em fluxo e formatação condicional) e geração de PowerPoint com imagem. `image-size` não é carregado no navegador (o `package.json` do `pptxgenjs` o desliga), então o ganho ali é de auditoria. Seguem 3 avisos só de desenvolvimento (`vitest`, `@vitest/mocker`, `tinypool`), que pedem trocar `vitest` 3 por 5: não afetam o que vai para produção; ficam para um bloco de ferramentas de teste.
- **Dependabot:** a PR #151 (ações do GitHub, todas fixadas por hash) foi mesclada depois de passar todos os checks.

**Sources:** evidências somente leitura de Supabase/pg_catalog e GitHub em 26/10/2026; [Supabase RLS](https://supabase.com/docs/guides/database/postgres/row-level-security), [Supabase Securing Data API](https://supabase.com/docs/guides/api/securing-your-api), [CRM #21](https://github.com/leandrosilveiradepaula/crm-infodive/issues/21).

## 11. Isolamento provado com duas empresas (30/12/2026)

Lacuna B4 da pesquisa de prontidão para SaaS: o servidor usa a chave `service_role`, que ignora o RLS; uma única consulta sem filtro de organização vazaria dados entre clientes e nada no banco pegaria. A varredura por texto (`test/tenant-query-scan.test.ts`) e a revisão manual de 56 consultas não achavam vazamento, mas nunca houve ensaio com duas empresas.

**O que foi construído** (somente local e CI, banco descartável; nada no banco hospedado):
- `test/database/two_company_seed.py`: semeador genérico que lê o catálogo do banco migrado e cria dados sintéticos das empresas A e B em todas as tabelas com `organization_id` (texto com marcador `ZA7xxxxx` / `ZB7xxxxx`, chaves estrangeiras da mesma empresa, regras `CHECK`). Cobre 86 das 98 tabelas que o papel do servidor consegue escrever; as outras 20 só são escritas por funções do banco e 12 (cadeia de cobrança mensal, extrato bancário e assinatura) não são semeadas e aparecem na saída do script.
- `test/two-company-isolation.sweep.test.ts` (só roda quando o orquestrador o dispara): chama os 597 métodos estáticos de serviço que recebem `organizationId`, **como empresa A, com os ids da empresa B** e com o id de B dentro dos objetos de entrada, contra o PostgREST real, com a mesma chave de servidor do aplicativo. Falha se (1) qualquer retorno trouxer marcador da empresa B, (2) algum dado da empresa B mudar (resumo por tabela antes e depois, no orquestrador) ou (3) alguma requisição em tabela de empresa não levar o filtro da empresa A (ou o id do usuário logado). Uma segunda passada com ids da empresa A mostra que a varredura chega aos dados (69 métodos devolveram dado da própria empresa em banco novo). Um teste "canário" executa de propósito uma consulta sem filtro e exige que os mesmos detectores a apontem.
- `test/database/verify_two_company_isolation_pg.py`: orquestrador (recusa banco que não seja o local descartável), roda no job `crm-pix-ofx-postgres.yml` com PostgREST `v12.2.3` na frente do banco; o job agora também dispara em mudanças de `src/services/**` e `src/lib/supabase/**`.

**Resultado:** 597 métodos, 490 chegaram ao banco, 1359 requisições; nenhum vazamento, nenhuma alteração nos dados da empresa B, nenhuma consulta sem filtro além das pesquisas pelo id do próprio usuário (`profiles`, `user_mfa`, `mfa_recovery_codes`, ator interno `system`).

**Poder de detecção (mutação):** removi o filtro de organização de `WaitlistService.forLead` (leitura) e de `WaitlistService.remove` (escrita). A varredura apontou os dois: marcador da empresa B devolvido, dado da empresa B alterado e consultas sem filtro. Mutações revertidas.

**Limites (o que a prova não cobre):** a varredura é heurística, monta argumentos pelo nome do parâmetro e métodos que exigem formatos específicos podem só devolver erro; rotas públicas por token, webhooks, rotas de API, ações de servidor fora de `src/services`, armazenamento (arquivos) e chamadas do Supabase Auth não são exercitados; chamadas externas (WhatsApp, IA, e-mail) são bloqueadas. Tabelas sem semente (lista na saída) ficam sem prova de dados. Não substitui a revisão de código nem um teste de invasão.

## 12. Lacunas residuais de SaaS (30/12/2026)

Três itens que a pesquisa deixou em aberto, sem migration:
- **Empresa sem acesso não recebe mensagem automática.** `OrganizationService.blockedIds()` lista as empresas suspensas, canceladas ou com teste vencido (falha fechada: se o estado não puder ser lido, a rotina para e aparece em `cron_runs`). As 10 rotinas que percorrem todas as empresas pulam essas empresas: lembretes e séries de consultas, liberação de horário não pago, lembretes de cobrança Pix, emissão e envio mensais de Pix, fechamento de repasses, pesquisas de satisfação, regra de "sem resposta", alertas de agenda e central de alertas, sincronização da Clínica Total. A limpeza de anotações paradas continua para todas (é manutenção, não envio).
- **Leitura de assinaturas por IA na sincronização de e-mail conta no limite do plano** (`ai_calls`); no limite a leitura de assinaturas para, os e-mails continuam sincronizando.
- **Trocar a própria senha tem limite de tentativas:** 5 senhas atuais erradas em 15 minutos bloqueiam a pessoa por 15 minutos (20 por endereço), mesma mensagem do login; acerto zera o contador. Novos baldes `password:user` e `password:ip` em `auth_attempts` (a tabela já aceita o formato).

Testes: `test/blocked-organization-jobs.test.ts`, `test/password-actions.test.ts`. Seguem em aberto: exportação sem os arquivos do armazenamento, fim do período não bloqueia sozinho (decisão de produto), códigos de recuperação invalidam se `SESSION_SECRET` mudar, `web_push_keys` sem troca pela tela, `agenda-alerts` mais frequente (depende de agendador), CSP completa com nonce e vitest 3→5.

## 13. Exportação com os arquivos do armazenamento (30/12/2026)

O comando `export` do operador passa a copiar também os arquivos da clínica dos 6 buckets privados (pasta `files/`), com `files.json` (tamanho e SHA-256 de cada) e aviso dos arquivos citados nas tabelas que não existem no armazenamento. Só lê; sem migration e sem tocar o banco hospedado nos testes. A lista de buckets é conferida por teste contra o código do aplicativo. Não testado com o armazenamento real do Supabase (apenas dublê); a primeira exportação real deve conferir `files.json` contra o painel. Fora da exportação: usuários do Supabase Auth.

## 14. Isolamento com duas empresas: ações, rotas, links e webhook (30/12/2026)

Amplia a seção 11. Agora o teste roda **uma vez como cada empresa** (A ataca B e B ataca A), e além dos serviços cobre o resto do servidor. Arquivos: `test/two-company-isolation.surface.test.ts`, `test/helpers/two-company.ts`, orquestrador `test/database/verify_two_company_isolation_pg.py`.

- **Ações de servidor** (459 funções em `src/app/**/*actions*.ts`): chamadas com a sessão da empresa-alvo do ataque (a pessoa e o perfil reais, lidos do banco) e com os ids da outra empresa. 438 chegaram ao banco.
- **Rotas de API** (27 manipuladores): ids da outra empresa na query, no corpo e no id de organização. Excluídas as rotas de cron, webhooks, saúde, operação e autenticação (têm segredo próprio) e as de link por token (próximo item). 25 chegaram ao banco.
- **Links e chaves:** os métodos de serviço que recebem token ou chave e as rotas públicas de proposta, chat do site e assinatura são chamados com os tokens da própria empresa; a resposta não pode trazer nada da outra. As consultas que resolvem a empresa a partir do segredo do link (convite, feed de alertas, instância do WhatsApp, pesquisa de satisfação, verificação do webhook) são as únicas permitidas sem filtro de empresa, listadas uma a uma no teste.
- **Webhook do WhatsApp:** as duas empresas têm número próprio e o **mesmo telefone de paciente**. Quatro mensagens assinadas para o número de uma empresa só podem aparecer nela; uma entrega assinada com o segredo da outra é recusada (403) e não grava nada.
- Se a tabela de uma empresa mudar durante o ataque da outra, o teste falha. Única exceção documentada: `channel_connections.last_test_*`. Uma entrega ao número de uma clínica com assinatura errada grava ali "assinatura não confere" (para a clínica ver o erro de segredo em Configurações → Canais). Quem conhecer o `phone_number_id` de uma clínica (não é segredo) pode, portanto, fazer esse aviso aparecer sem que haja erro real. Não expõe nem altera dados; fica registrado como comportamento conhecido.

**Resultado** (banco novo, Postgres 16, PostgREST 12.2.3): nenhum vazamento, nenhum dado da empresa-alvo alterado, nenhuma consulta sem filtro além das listadas, nas duas direções. **Poder de detecção:** removido o filtro de empresa de `WhatsAppService.conversationFor`, a varredura apontou a consulta sem filtro nos serviços e nas ações (mutação revertida).

**Ainda fora:** webhook Evolution (a ligação por instância e segredo de cabeçalho não foi montada no teste), rotas de cron (segredo de agendador), armazenamento (arquivos) e Supabase Auth; chamadas externas (WhatsApp, IA, e-mail) seguem bloqueadas. Métodos que exigem formato de argumento específico podem só devolver erro.

## 15. Dependências, vitest 5 e política de scripts com nonce (30/12/2026)

- **Dependências:** apareceram avisos novos de `ws` (alto, em produção) e `js-yaml`; `npm audit fix` os resolveu. Produção: 0 vulnerabilidades. `vitest` 3 → 5.1.2 (com `@types/node` 22) resolveu os 3 avisos que só afetavam desenvolvimento: `npm audit` total em 0. O vitest 5 recusa `vi.mock` dentro de `describe` (um teste foi ajustado) e a configuração passou a `vitest.config.mts`. A suíte tem 6 falhas, todas de antes e só do Windows (CRLF); os 3 arquivos que falhavam ao carregar passaram a carregar.
- **Política de scripts (CSP) com nonce:** o middleware gera um nonce por requisição e põe `script-src 'self' 'nonce-…' 'strict-dynamic'` (mais `object-src 'none'`, `base-uri`, `form-action` e `frame-ancestors`; só `/chat/<chave>` pode ser embutido). Um `<script>` ou um `onerror=` injetado na página não tem nonce e não executa. Estilos ficam sem regra, de propósito (os componentes usam estilos inline). Regras em `src/config/csp.ts`; chave de emergência `CRM_CSP_SCRIPT_RULE=off` (roteiro 7 de `OPERATIONS_RUNBOOKS.md`).
- **Verificado no Chrome**, com o app de produção (`next build` + `next start`), banco local com duas empresas e sessão da empresa A: 17 telas (hoje, dashboard, agenda, leads, pipeline, contatos, inbox, atendimento, financeiro, relatórios, configurações, propostas, produtos, automações, integrações, service desk, login) nos temas claro e escuro, 0 violações da política e todas carregaram os scripts; um script inline e um `onerror` injetados na resposta do servidor foram bloqueados. Não testado: o site em produção na Vercel (só depois do deploy), telas públicas por token (portal, proposta, pesquisa, chat) e o simulador de áudio.

## 16. Telas públicas, webhook Evolution e arquivos no teste de isolamento (30/12/2026)

- **Telas públicas sob a política de scripts:** com `next build` + `next start`, sem sessão, no Chrome, nos temas claro e escuro e em 420 px: `/chat/<chave>` (widget real, embutível), `/pesquisa/<token>`, `/proposals/public/<token>`, `/portal/<token>`, `/tv/<token>`, `/redefinir-senha/<token>`, `/login` e `/privacidade`. Todas responderam 200, hidrataram e tiveram 0 violações. Não testado: o simulador de áudio. O site em produção foi verificado depois do deploy da seção 15 (`/login` e `/privacidade`, 0 violações).
- **Webhook Evolution:** o teste de isolamento cria uma conexão `whatsapp_evolution` por empresa, com segredo próprio, e prova que a instância mais o segredo definem a empresa: 4 mensagens legítimas caem só na empresa certa; segredo errado ou instância de outra empresa dá 403 e não grava nada.
- **Arquivos (Storage):** o harness emula o Supabase Storage em memória (6 buckets, um arquivo por empresa e bucket) e registra toda operação. Um ataque que liste, assine, baixe, mova, copie, envie ou apague fora da pasta da empresa (`<empresa>/` ou `refunds/<empresa>/`), ou que altere o arquivo da outra empresa, reprova o teste. Chamadas da própria empresa não são julgadas pelo caminho, porque os caminhos das linhas semeadas são texto sintético; a garantia deles é o filtro por organização na leitura da linha (conferido em `DocumentService.getSignedUrl`). Teste de mutação: remover o `.eq('organization_id', …)` desse método reprova o teste nos dois sentidos (serviço e 3 ações); revertido.
- **Limite:** é um duplo do Storage, não o Supabase real; regras de acesso do bucket em si (políticas do Storage) não são exercitadas. Rotas de cron ainda sem cenário próprio de isolamento.

## 17. Referências entre empresas: achado do teste e trava no banco (30/12/2026)

- **Achado:** o teste de isolamento passou a conferir, depois de cada rodada, se alguma linha de uma empresa aponta para uma linha de outra (todas as 116 chaves estrangeiras entre tabelas com `organization_id`), e a registrar escritas aceitas que gravam o id da outra empresa. Ele mostrou que 8 caminhos aceitavam o id de lead, negócio ou conversa de outra empresa e gravavam a linha (na empresa de quem chamou) apontando para a linha alheia: propostas (`ProposalService.createProposal` e as 2 ações), atividades (`ActivityAiService.onDealCreated`, `ServiceFlowService.task`), lista de espera (`WaitlistService.add`) e mensagens (`WhatsAppService.handToTeam`, `systemLine`). A linha ficava na empresa certa e a outra empresa não via nada, mas um `join` posterior (por exemplo o nome do lead ao lado da proposta) mostraria o dado alheio. Para explorar é preciso conhecer um UUID da outra empresa.
- **Correção na raiz (migration `20270215000000`, aditiva e idempotente):** `enforce_same_organization()` e, para cada chave estrangeira de coluna única entre duas tabelas que têm `organization_id`, um gatilho `zz_same_org_<coluna>` que recusa (erro `CRM_CROSS_ORGANIZATION_REFERENCE`) a linha cuja empresa difere da empresa da linha apontada. São 116 gatilhos, criados a partir do catálogo por `guard_same_organization_references()`; uma migration futura que crie tabela com referência deve chamar essa função de novo, e o teste de isolamento reprova se alguma referência ficar sem gatilho. Linhas já gravadas não são tocadas; linhas ou pais sem empresa são ignorados. Os serviços não foram alterados: a trava cobre também caminhos que o teste não alcança.
- **Verificado:** o teste reprovava com os 8 caminhos antes dos gatilhos e passa depois, nos dois sentidos; o replay completo das migrations em banco novo passa (116 gatilhos).
- **Rotas de cron:** novo cenário (`test/two-company-isolation.cron.test.ts`): as 5 rotas recusam chamada sem o segredo (401), e com ele rodam com as duas empresas ligadas em todos os jobs (lembretes, pesquisa, pagamentos, inatividade, repasses, alertas) e com um lembrete de consulta pronto em cada empresa. Toda saída para serviço externo é registrada (não sai nada de verdade) e cada mensagem tem de levar só o token, o número e os dados de uma empresa. Teste de mutação: fazer `ChannelConnectionService.row` ignorar a empresa mistura o token de A com o paciente de B e reprova o teste; revertido.
- **Aplicada em 31/12/2026** no `crm-homologacao` (PR #165): 116 gatilhos e 2 funções sem acesso para `anon` e `authenticated`; 0 linhas cruzadas antes. O script de lista de espera passou a esperar o novo erro, que dispara antes da chave composta.
- **Segunda rodada dos cron (31/12/2026):** o cenário passou a ter também um lead parado há 30 dias em cada empresa (a inatividade move os dois para fora do funil) e a pesquisa de satisfação envia uma mensagem por empresa; a lista de mensagens externas é conferida da mesma forma. O simulador de áudio não precisa de teste sob a política de scripts: ela só define `script-src`, `object-src`, `base-uri`, `form-action` e `frame-ancestors`, sem `media-src` nem `connect-src`, então áudio e gravação não são restringidos.
- **Limites:** cobrança Pix automática e repasses rodam nas duas empresas, mas sem dados de gatilho (contadores em 0; precisam de atendimentos concluídos com plano e preço). `app_settings` fica fora da checagem de escrita (texto livre da empresa).
