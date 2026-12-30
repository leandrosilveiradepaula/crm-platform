# Exportação e exclusão dos dados de uma clínica

Para o operador da plataforma. A exportação existe e é segura de rodar. A exclusão **não tem código**: é um procedimento escrito, feito só quando o proprietário pedir de forma explícita.

## 1. Exportar os dados (portabilidade)

```powershell
$env:NEXT_PUBLIC_SUPABASE_URL = "https://<projeto>.supabase.co"
$env:SUPABASE_SERVICE_ROLE_KEY = "<chave de serviço>"
node scripts/provision-organization.mjs export --org <id da clínica> --out .\exportacao-clinica --yes   # --no-files deixa os arquivos de fora
```

- Gera um arquivo JSON por tabela com as linhas daquela clínica, mais `organization.json` e `manifest.json` (contagem de linhas por tabela e as colunas deixadas de fora).
- O banco decide o que sai: `export_catalog()` lista toda tabela com `organization_id`, menos as tabelas de plataforma (`password_reset_tokens`, `organization_subscriptions`, `organization_usage`, `organization_events`). Tabela nova entra sozinha.
- **Nunca saem** as colunas com nome que lembre segredo (`ciphertext`, `secret`, `token`, `password`, `api_key`, `private`, `credential`, `hash`, `salt`): chaves de integração guardadas, tokens de links públicos, a senha do portal do plano de saúde do paciente. O `manifest.json` diz quais ficaram de fora. O teste `test/database/verify_plans_usage_export_pg.py` falha se uma coluna com nome assim sair.
- O comando só lê (e grava um evento `exported` em `organization_events`). Funciona também para clínica suspensa ou com assinatura encerrada.
- **Arquivos do armazenamento:** por padrão o comando também baixa os arquivos da clínica dos buckets privados (`documents`, `session-audio`, `patient-consents`, `patient-referrals`, `professional-invoices`, `monthly-pix-receipts`, incluindo `refunds/`), para a pasta `files/<bucket>/<caminho>`. Só entram objetos sob o id da clínica. `files.json` lista cada arquivo com tamanho e SHA-256 (para conferir a entrega sem abrir o conteúdo) e o `manifest.json` traz a contagem, os buckets que o projeto não tem e os arquivos citados nas tabelas que não foram achados no armazenamento (o comando avisa). Nomes de objeto com `..`, barra invertida ou `:` são recusados. O teste `test/billing-script.test.ts` falha se o aplicativo passar a usar um bucket que a lista não tem.
- **Ainda fora:** usuários do Supabase Auth (e-mails de acesso) e o que mora só em serviços externos (WhatsApp, e-mail).
- Os arquivos têm dados de pacientes (dados de saúde). Guarde em disco protegido, entregue por canal seguro (não por e-mail comum) e apague a cópia local depois de confirmada a entrega.

## 2. Encerrar a assinatura (sem apagar nada)

```powershell
node scripts/provision-organization.mjs cancel --org <id> --reason "pedido da clínica" --yes
```

A clínica deixa de entrar (a mensagem diz que a assinatura foi encerrada). Os dados continuam no banco. Para reabrir: `set-plan`.

## 3. Excluir os dados (procedimento, sem script)

Não existe comando que apague uma clínica, de propósito. Quando o proprietário pedir:

1. **Pedido por escrito** de quem tem poder sobre a clínica, com identidade conferida, guardado fora do sistema.
2. **Prazos legais antes de tudo.** Prontuário e anotações de atendimento têm prazo mínimo de guarda (a Lei 13.787/2018 fala em 20 anos para o prontuário; registros fiscais e financeiros têm prazos próprios). Confirmar com assessoria jurídica o que pode ser apagado agora e o que deve ser guardado ou anonimizado; registrar a decisão.
3. **Exportar e entregar** os dados e os arquivos (seção 1) e confirmar o recebimento.
4. **Cópia de segurança:** o plano atual do Supabase é gratuito e não tem backup automático. Antes de apagar, decidir se uma cópia fica guardada e por quanto tempo, e dizer isso à clínica.
5. **Apagar em um ambiente descartável primeiro:** montar a lista de tabelas pelo `export_catalog()` e a ordem de exclusão respeitando as chaves estrangeiras; ensaiar numa cópia com dados sintéticos; só então rodar no projeto real, dentro de uma transação, com o proprietário acompanhando e conferindo as contagens antes de confirmar.
6. **Fora do banco:** apagar os objetos da clínica nos buckets de arquivos e os usuários correspondentes no Supabase Auth.
7. **Registrar** o que foi apagado, quando e por quem, em `docs/codex/CURRENT_TASK.md`, sem dados pessoais.

Quando a venda do produto começar, vale transformar este procedimento em ferramenta própria, depois de decidida a política de retenção com o jurídico.
