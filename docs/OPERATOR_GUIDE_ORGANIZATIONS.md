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

## Link de nova senha dentro do sistema

Em Configurações → Usuários, o administrador usa o botão **Nova senha** ao lado de um membro. O sistema mostra o link uma única vez, para ser entregue à pessoa (o sistema não envia e-mail). O link vale 24 h, só funciona uma vez, fica registrado na auditoria e cancela o link anterior daquela pessoa. Ao redefinir, todas as sessões antigas da pessoa são encerradas.

## Limites de tentativas

Depois de 5 senhas erradas para o mesmo e-mail em 15 minutos, ou 20 do mesmo endereço, o acesso fica bloqueado por 15 minutos com mensagem genérica. Link de nova senha e convite têm limite próprio (10 erros em 15 minutos, bloqueio de 30). Os contadores guardam só um código de verificação (HMAC), nunca o e-mail nem o endereço, e são apagados após 2 dias pela rotina diária.
