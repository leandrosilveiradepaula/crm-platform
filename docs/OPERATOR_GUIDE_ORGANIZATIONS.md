# Guia do operador: clínicas, acessos e links de nova senha

Para quem opera a plataforma (hoje, o proprietário). Não existe cadastro público: uma clínica só nasce por este roteiro.

## Antes de usar

- Node.js instalado e o repositório baixado (`npm install`).
- No PowerShell, na mesma janela, defina o endereço do projeto Supabase e a chave de serviço. **Nunca** grave a chave em arquivo do repositório nem a cole em conversa.

```powershell
$env:NEXT_PUBLIC_SUPABASE_URL = "https://<projeto>.supabase.co"
$env:SUPABASE_SERVICE_ROLE_KEY = "<chave de serviço>"
$env:NEXT_PUBLIC_SITE_URL = "https://<endereço do sistema>"   # usado nos links
```

- Comandos que escrevem exigem `--yes` e mostram antes o endereço do banco de destino. Sem `--yes`, nada é gravado.

## Comandos

```powershell
node scripts/provision-organization.mjs list
node scripts/provision-organization.mjs create --name "Clínica Exemplo" --admin-email admin@exemplo.com --yes
node scripts/provision-organization.mjs invite --org <id> --admin-email outro@exemplo.com --yes
node scripts/provision-organization.mjs reset-link --email admin@exemplo.com --yes
node scripts/provision-organization.mjs suspend --org <id> --reason "motivo" --yes
node scripts/provision-organization.mjs resume --org <id> --yes
```

- **create:** cria a clínica e o convite do primeiro administrador (papel `admin`, válido por 7 dias) e imprime o link `/login?invite_token=...`. Envie o link à pessoa por um canal seguro.
- **invite:** novo convite de administrador para uma clínica que já existe (o anterior para o mesmo e-mail é cancelado). Recusa e-mail que já tem acesso.
- **reset-link:** gera o link de nova senha (uso único, 24 h) para quem ficou sem acesso. Só funciona para uma pessoa ativa e única com aquele e-mail.
- **suspend / resume:** suspende ou reativa a clínica. Suspensa, ninguém entra e as sessões abertas caem em até 15 segundos.

### Planos, teste, uso e exportação

```powershell
node scripts/provision-organization.mjs plans
node scripts/provision-organization.mjs plan-save --code basico --name "Básico" --users 5 --whatsapp 1000 --ai 200 --yes
node scripts/provision-organization.mjs set-plan --org <id> --plan basico --period-ends 2027-02-28 --yes
node scripts/provision-organization.mjs start-trial --org <id> --plan basico --days 14 --yes
node scripts/provision-organization.mjs cancel --org <id> --reason "motivo" --yes
node scripts/provision-organization.mjs usage --org <id>
node scripts/provision-organization.mjs export --org <id> --out .\exportacao-clinica --yes
```

- **plan-save:** cria ou altera um plano. Limite que não for informado (ou `ilimitado`) fica sem limite: `--users` (pessoas com acesso, contando convites pendentes), `--whatsapp` (mensagens por mês) e `--ai` (usos de IA por mês). O sistema não tem preço nem cobrança: quem cobra é você, fora dele.
- **set-plan:** põe a clínica no plano como assinatura ativa (também tira de teste ou de encerramento). `--period-ends` só informa até quando o período está pago; o sistema **não bloqueia sozinho** quando ele passa: suspenda ou encerre à mão.
- **start-trial:** teste de 1 a 90 dias. Terminado o teste, a clínica deixa de entrar com a mensagem de teste encerrado.
- **cancel:** encerra a assinatura sem apagar nada. A clínica deixa de entrar.
- **usage:** plano, pessoas, convites pendentes e uso do mês (mês de São Paulo).
- **export:** os dados da clínica em arquivos JSON e os arquivos dos buckets (`--no-files` os deixa de fora); ver [ORGANIZATION_DATA_EXPORT_AND_ERASURE.md](ORGANIZATION_DATA_EXPORT_AND_ERASURE.md). A exclusão é só procedimento, sem comando.
- Clínica sem assinatura registrada não tem limites e continua entrando (as que existiam antes desta tabela).
- Todo comando que escreve grava uma linha em `organization_events` (o que foi feito e quando).

## Link de nova senha dentro do sistema

Em Configurações → Usuários, o administrador usa o botão **Nova senha** ao lado de um membro. O sistema mostra o link uma única vez, para ser entregue à pessoa (o sistema não envia e-mail). O link vale 24 h, só funciona uma vez, fica registrado na auditoria e cancela o link anterior daquela pessoa. Ao redefinir, todas as sessões antigas da pessoa são encerradas.

## Limites de tentativas

Depois de 5 senhas erradas para o mesmo e-mail em 15 minutos, ou 20 do mesmo endereço, o acesso fica bloqueado por 15 minutos com mensagem genérica. Link de nova senha e convite têm limite próprio (10 erros em 15 minutos, bloqueio de 30). Os contadores guardam só um código de verificação (HMAC), nunca o e-mail nem o endereço, e são apagados após 2 dias pela rotina diária.

## Acompanhamento e duas etapas (passo 4)

- `ops-status`: última execução de cada rotina agendada, as atrasadas (sem rodar há mais de 36 horas) e o que não terminou `ok` nos últimos 7 dias. Só leitura.
- `mfa-reset --email <e-mail> --yes`: remove a verificação em duas etapas de uma pessoa que perdeu o celular e os códigos de recuperação. Fica em `organization_events`.
- `mfa-optional --org <id> --yes`: a clínica deixa de exigir a verificação (resgate; para exigir, o administrador da clínica liga em Configurações → Segurança).
- Site fora do ar: o workflow `uptime-check.yml` chama `/api/health` a cada 30 minutos e falha quando não há 200; precisa da variável `CRM_PUBLIC_URL` no GitHub. Detalhes e roteiros de homologação, backup e troca de chave em [OPERATIONS_RUNBOOKS.md](OPERATIONS_RUNBOOKS.md).
