# Planos de saúde: regras por plano, token, limite, carência e encaminhamento

Estado em 24/12/2026: **PR 1** (regras, ficha, consulta, encaminhamento; migration `20270124000000`, aplicada) e **PR 2** (a receber por plano e pendências; migration `20270125000000`). **Malote e retorno** (migration `20270206000000`, decisão de 29/12/2026: o convênio é conferido contra o malote enviado). Falta importar o arquivo de pagamento que cada plano devolve (depende de exemplos reais). O CRM não envia nada ao plano: a clínica baixa a planilha e a envia.

## Regras de cada plano (Configurações → Agenda → Planos de saúde → “Regras do plano”)
Ficam no cadastro do plano (`app_settings`, chave de agenda), sem migration:
- pede carteirinha, senha, token a cada sessão, encaminhamento médico;
- limite de sessões por mês (vazio: sem limite);
- carência em dias, por serviço (ex.: psiquiatria), contada da data de início do plano do paciente;
- prazo de pagamento do plano, em dias após a sessão: passado o prazo, a sessão não paga aparece “em atraso”.
Carências de serviços removidos da agenda são descartadas ao salvar.

## Ficha do paciente (Recepção, Gerente e Administrador: `leads:edit`)
Bloco “Plano de saúde” (tabela `patient_health_plans`, migration `20270124000000`): plano, carteirinha, titular, validade, início do plano e senha. A senha do plano é guardada em texto normal (decisão do proprietário em 24/12/2026; migration `20270126000000`), só no servidor: não volta ao navegador junto com o plano, só pelo botão “Mostrar senha”, que grava `clinical.health_plan_password.view` na auditoria antes de exibir. Não depende da `CRM_SECRETS_KEY`. Sem plano, o paciente é particular. A senha não entra na exportação LGPD (só “senha salva: sim/não”) e é apagada com o paciente.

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
- **Validade e quantidade (31/12/2026, migration `20270217000000`):** dois campos opcionais por encaminhamento, preenchidos pela Recepção quando o documento diz: **Vale até** (último dia coberto; a sessão nesse dia ainda é coberta) e **Sessões autorizadas** (1 a 500, contadas a partir da data do encaminhamento, ou do dia em que o arquivo foi recebido se não houver data). Sem eles, nada vence nem se esgota, como antes. Para planos que exigem encaminhamento, duas pendências novas aparecem no painel da consulta e na lista de pendências da Agenda: **encaminhamento vencido** (todos os conferidos estão vencidos na data da sessão) e **sessões do encaminhamento usadas** (a sessão é a de número maior que a quantidade autorizada, entre as sessões do plano do paciente desde o início do encaminhamento; faltas, canceladas e as confirmadas como particulares não contam). Vale o encaminhamento conferido mais recente que ainda esteja em vigor; um novo substitui o vencido. Não são decisões de "atender como particular": a solução é um encaminhamento novo. Limite conhecido: a lista de pendências lê até 1.000 sessões por lote de pacientes; acima disso a contagem pode ficar abaixo do real (nunca acima).
- Acesso: Recepção, Gerente e Administrador; cada listagem e cada abertura gravam `clinical.referral.view`. O Terapeuta vê só o resumo (CID, médico, data) do último encaminhamento conferido dos **próprios** pacientes, dentro do histórico já auditado. Financeiro e Consulta não veem.

## Pendências e a receber (PR 2)
- **Pendências na Agenda** (`leads:edit`): o painel “Pendências dos planos de saúde” lista as consultas de duas semanas atrás até 30 dias à frente, de pacientes com plano, que ainda pedem token, decisão de limite/carência, carteirinha, senha, data de início ou encaminhamento. A conta é feita em lote, não consulta a consulta.
- **Financeiro → Convênios** (`/financeiro/convenios`; ver: `billing:view`, registrar: `billing:confirm`, ou seja, Administrador e Financeiro): para cada sessão realizada de plano, o valor que o plano paga (o do “Valor da consulta” registrado) e a situação: **a receber**, **em atraso** (passou o prazo do plano), **paga** (com o valor recebido e a data), **glosada** (com o motivo) ou **sem valor do plano** (paciente com plano cuja sessão não tem valor registrado ou cadastrado). Resumo por plano e filtro por período e plano. Sessão de plano que exige token e não tem token aparece com o aviso de que o plano pode recusar.
- **Malote:** marcar as sessões de um plano (com valor, ainda não enviadas), informar a data de envio e o protocolo e **Montar malote** (até 500 sessões, `health_plan_batches` e `health_plan_batch_items`, que guardam o valor enviado). A **planilha** CSV traz data, paciente, carteirinha, serviço, valor e token, nunca a senha do plano; só quem registra baixa a baixa, e cada download é auditado. Uma sessão está em um malote só; o malote pode ser excluído enquanto nenhuma sessão tiver retorno.
- **Retorno:** só uma sessão enviada em malote pode ser marcada **paga** ou **glosada**. Cada malote mostra enviado, pago, glosado e sessões sem retorno. O valor pago entra em **Recebimentos** (forma “Convênio”) e no CSV.
- Nada confirma depósito: a equipe marca paga ou glosada depois de conferir o pagamento que o plano mandou. Tabela `appointment_plan_settlements` (só o resultado; escrita pelas funções `record_plan_settlement` e `clear_plan_settlement`, só Administrador e Financeiro, só para sessões cujo último valor registrado é de plano). É registro financeiro: continua quando o paciente é excluído pela LGPD.
- Uma próxima etapa preencherá paga/glosada a partir do arquivo que o plano envia.

## LGPD
- Exportação: plano (sem senha) e metadados dos encaminhamentos (sem o arquivo).
- Exclusão do paciente: apaga plano, senha e encaminhamentos (linhas por gatilho em `leads.erased_at`; arquivos removidos antes pela aplicação — se a remoção falhar, nada é apagado e dá para repetir). Consultas, registros financeiros e anotações de atendimento continuam, como antes.

## Limites conhecidos
- O painel de cada consulta carrega ao abrir; a visão geral é a lista de pendências da Agenda.
- A planilha do malote é um CSV único; o formato de cada operadora ainda não é gerado. Sessão glosada não é reenviada em outro malote.
- “Salvar como encaminhamento” exige a conversa ligada a um paciente; sem paciente ligado, o botão pede a ligação.
- Só consultas do CRM (não as lidas do Clínica Total) usam token e limite.
- Validado só por testes, replay em PostgreSQL descartável e leitura de código; não foi testado no navegador nem com WhatsApp real.
