# Planos de saúde: regras por plano, token, limite, carência e encaminhamento

Estado em 24/12/2026 (PR 1 do faturamento de convênio). Fases seguintes: **PR 2** (a receber por plano) e **PR 3** (importar o malote que cada plano envia à clínica; depende de exemplos reais de cada plano). Nada é enviado ao plano pelo CRM: o plano já conhece as sessões pela autorização e pelo token.

## Regras de cada plano (Configurações → Agenda → Planos de saúde → “Regras do plano”)
Ficam no cadastro do plano (`app_settings`, chave de agenda), sem migration:
- pede carteirinha, senha, token a cada sessão, encaminhamento médico;
- limite de sessões por mês (vazio: sem limite);
- carência em dias, por serviço (ex.: psiquiatria), contada da data de início do plano do paciente.
Carências de serviços removidos da agenda são descartadas ao salvar.

## Ficha do paciente (Recepção, Gerente e Administrador: `leads:edit`)
Bloco “Plano de saúde” (tabela `patient_health_plans`, migration `20270124000000`): plano, carteirinha, titular, validade, início do plano e senha. A senha é guardada **criptografada** (AES-256-GCM, `CRM_SECRETS_KEY`), nunca volta ao navegador; “Mostrar senha” grava `clinical.health_plan_password.view` na auditoria antes de exibir. Sem a chave de segurança configurada o servidor recusa salvar a senha. Sem plano, o paciente é particular. A senha não entra na exportação LGPD (só “senha salva: sim/não”).

## Consulta
Painel “Plano de saúde” na Agenda e na ficha de agendamento (`appointment_plan_authorizations`):
- **Token:** um por sessão, registrado pela Recepção; a consulta fica pendente até ele existir.
- **Limite mensal:** conta as sessões do paciente no mês do calendário (fuso da clínica), na ordem do horário; canceladas, faltas e sessões já confirmadas como particulares não contam. Passou do limite, o sistema avisa e a Recepção confirma “Atender como particular”.
- **Carência:** dentro do prazo, o sistema avisa e a Recepção confirma o atendimento particular. Se o serviço tem carência e falta a data de início do plano, pede a data.
- Também avisa carteirinha/senha/encaminhamento faltando e carteirinha vencida.
- Confirmado como particular, a sessão sai das regras do plano; “Valor da consulta” já vem sugerindo Particular. Para os demais, sugere o plano do paciente.

## Encaminhamento médico (CID)
O paciente envia o PDF/foto pelo WhatsApp. Na conversa ligada ao paciente, a Recepção clica em **“Salvar como encaminhamento”** (nada é guardado sozinho). O arquivo (JPG, PNG, WebP ou PDF, até 8 MB, tipo conferido pelo conteúdo) vai para o bucket privado `patient-referrals`; link temporário de 90 s.
- **IA opcional:** “Sugerir com IA” envia a imagem ao provedor configurado (só imagens; PDF é digitado) e devolve CID, médico e data; nada é salvo até a Recepção conferir e salvar. Dado de saúde sai do sistema para o provedor — convém constar na política de privacidade.
- A Recepção marca “conferi o arquivo: tem o CID e a assinatura do médico”. A IA não valida assinatura.
- Acesso: Recepção, Gerente e Administrador; cada listagem e cada abertura gravam `clinical.referral.view`. O Terapeuta vê só o resumo (CID, médico, data) do último encaminhamento conferido dos **próprios** pacientes, dentro do histórico já auditado. Financeiro e Consulta não veem.

## LGPD
- Exportação: plano (sem senha) e metadados dos encaminhamentos (sem o arquivo).
- Exclusão do paciente: apaga plano, senha e encaminhamentos (linhas por gatilho em `leads.erased_at`; arquivos removidos antes pela aplicação — se a remoção falhar, nada é apagado e dá para repetir). Consultas, registros financeiros e anotações de atendimento continuam, como antes.

## Limites conhecidos
- O aviso de pendências carrega ao abrir o painel de cada consulta; ainda não há lista “consultas com pendência” (vem com a PR 2).
- “Salvar como encaminhamento” exige a conversa ligada a um paciente; sem paciente ligado, o botão pede a ligação.
- Só consultas do CRM (não as lidas do Clínica Total) usam token e limite.
- Validado só por testes, replay em PostgreSQL descartável e leitura de código; não foi testado no navegador nem com WhatsApp real.
