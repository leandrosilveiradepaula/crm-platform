# Estudo: responsável financeiro do paciente

Estudo do código (modo leitura) em 23/12/2026, sobre o `main` após a PR #105. Feito por um único agente, sem verificação cruzada; descreve o que o código faz hoje e propõe um desenho. Não há decisão jurídica aqui (ver seção 6).

## 1. O problema

Hoje a cobrança supõe que quem paga é o próprio paciente. Na clínica isso falha em casos comuns: criança ou adolescente (pai/mãe paga), paciente com familiar que arca, convênio ou empresa. O paciente é uma linha de `leads`; não existe outra pessoa ligada a ele.

## 2. Como o dinheiro e o contato fluem hoje

1. **Cobrança.** `monthly_billing_charges` e `monthly_billing_pix_requests` apontam só para `patient_id` (`lead`). A solicitação guarda `patient_name` como foto do nome (`supabase/migrations/20261227000000_platform_monthly_pix_charges.sql:9`).
2. **Consentimento de cobrança por WhatsApp.** `patient_monthly_due_preferences` guarda `whatsapp_billing_opt_in` e `whatsapp_billing_opt_in_phone` (o número autorizado), alterados só pela função `set_patient_whatsapp_consent` (`20270109000000_platform_payment_policies.sql:70`).
3. **Destinatário.** O envio automático usa `leads.mobile_phone` ou `leads.phone` do paciente e **recusa** se o número mudou desde o consentimento (`WhatsAppService.ts:925-928`, código `phone_changed_since_consent`). O envio manual exige o número autorizado igual ao consentido (`begin_charge_manual_delivery`, `20270114000000_platform_manual_pix_delivery.sql:20-30`).
4. **Texto da mensagem.** Cumprimenta pelo primeiro nome do paciente e fala "referente a N consulta(s)" (`WhatsAppService.ts:951-957`).
5. **Comprovante.** Chega pela conversa do WhatsApp (`PixReceiptService.ts`, com `conversation_id`); a equipe financeira confere no extrato. A conciliação OFX usa valor e TxID, não o nome do pagador.
6. **Exportação e exclusão LGPD.** Exportação inclui o financeiro do paciente; a exclusão anonimiza `leads` e limpa telefone/consentimento, mas não conhece outra pessoa ligada ao paciente (`20270119000000_platform_patient_erasure.sql`).
7. **Acesso.** Só `billing:view` vê pagamento e dados fiscais do paciente (`getLeads` os remove dos demais perfis).

## 3. O que falta

| # | Lacuna | Efeito |
|---|---|---|
| G1 | Não há cadastro de responsável | Cobrança e contato só chegam ao paciente |
| G2 | Consentimento é do paciente e do número dele | Enviar ao responsável exigiria consentimento **dele**, que não existe |
| G3 | Mensagem trata o destinatário como o paciente | Pai/mãe receberia "Olá, <nome da criança>" |
| G4 | Comprovante e conversa ligam ao número que escreveu | A conversa do responsável não é a do paciente; o comprovante pode não ser associado |
| G5 | Exportação/exclusão LGPD ignoram terceiros | Dados do responsável ficariam fora do pedido do titular |
| G6 | Extrato (Recebimentos) mostra só o paciente | Quem pagou não aparece |

## 4. Desenho proposto

**Modelo.** Nova tabela `patient_financial_guardians` (uma por paciente, v1): `organization_id`, `lead_id`, `name`, `relationship` (pai/mãe, familiar, empresa, outro), `cpf` opcional, `phone`, `email` opcional, `whatsapp_billing_opt_in`, `whatsapp_billing_opt_in_phone`, auditoria (`updated_by`, `updated_at`), `erased_at`. RLS ligado, sem acesso direto; escrita por função `SECURITY DEFINER` só para `billing`/gerência, como `set_patient_whatsapp_consent`. A tabela é separada de `leads` para que o responsável nunca vire "paciente" (nem apareça na Jornada, busca ou agenda).

**Regra de destinatário.** `billing_recipient` do paciente = `patient` (padrão) ou `guardian`. Com `guardian`, o envio usa o telefone e o **consentimento do responsável**; se faltar consentimento ou o número mudou, aplica a mesma recusa de hoje. Não se mistura: nunca cai de volta para o paciente sem ação humana.

**Mensagem.** Com responsável: "Olá, <primeiro nome do responsável>! Segue o Pix referente às consultas de <primeiro nome do paciente>…". O nome do paciente na mensagem é dado de saúde indireto; usar só o primeiro nome.

**Comprovante.** Associar pela cobrança em aberto do paciente também quando a conversa for a do responsável (ligar a conversa ao responsável pelo telefone consentido). A conferência no extrato continua manual.

**Telas.** Ficha do paciente → aba Financeiro (já restrita a `billing:view`): bloco "Responsável financeiro" com nome, parentesco, CPF, telefone, consentimento e escolha de destinatário. Recebimentos e Cobranças mostram "Pago por/Cobrado de" quando houver. Recepção/Consulta e Terapeuta não veem o bloco.

**LGPD.** Exportação do paciente inclui o responsável; exclusão do paciente anonimiza o responsável na mesma transação (`erase_patient_data`). Pedido do próprio responsável: tratar como pedido de titular separado (fora da v1; o dado fica em um único lugar, o que facilita).

## 5. Fases

1. **Cadastro** (migration + função + bloco na ficha + exportação/exclusão + auditoria). Sem mudar envio.
2. **Cobrança ao responsável** (destinatário, consentimento próprio, mensagem, recusas, testes de banco e de envio).
3. **Comprovante e extratos** (associação pela conversa do responsável; "Cobrado de/Pago por" em Recebimentos e CSV).

Sugestão: fases 1 e 2 em uma PR (uma migration), fase 3 em outra só se o fluxo real de comprovante exigir.

## 6. Decisões e riscos

- **Mais de um responsável por paciente** (ex.: pai e mãe dividindo)? A v1 propõe um; dois exige divisão do valor, que é outra regra financeira.
- **Quem emite recibo/nota?** Este estudo não cobre fiscal; se o recibo deve sair no CPF do responsável, é decisão contábil.
- **Paciente menor de idade:** a base legal e o consentimento do responsável pelo menor merecem orientação jurídica; o sistema só registra quem consentiu e quando.
- **Telefone igual ao do paciente:** permitir, mas o consentimento continua separado.
- **Risco principal:** enviar cobrança (dado de saúde indireto) para número errado; por isso consentimento próprio, recusa se o número mudar e nenhum fallback automático.
- **Fora do escopo:** convênio/empresa como pagador com contrato próprio.

## 7. Implementado (fases 1 e 2)

- Migration `20270120000000_platform_financial_guardian.sql`: tabela `patient_financial_guardians` (um responsável por paciente, sem acesso direto; escrita só pelas funções `set_patient_financial_guardian` e `set_financial_guardian_whatsapp_consent`, para Administrador e Financeiro), consentimento ligado ao telefone do responsável (trocar o número ou desativar encerra a autorização), `begin_charge_manual_delivery` passa a exigir o consentimento de quem é cobrado, e a exclusão do paciente (`erased_at`) apaga o responsável na mesma transação.
- Ficha do paciente (aba de dados, só com `billing:view`): chave "Responsável financeiro" com nome, relação, telefone, CPF, e-mail e autorização de WhatsApp. Edição exige `billing:confirm`.
- Cobrança: com o responsável ativo, o envio manual e o automático usam o telefone, o nome e o consentimento dele; sem consentimento ou com número alterado, recusam (sem voltar para o paciente). A fila automática só considera o consentimento do responsável. A mensagem cita o primeiro nome do paciente.
- Exportação LGPD inclui o responsável.
- Decisões adotadas na v1: um responsável por paciente; recibo/nota e base legal para menores seguem fora do sistema.
- **Fase 3 (sem migration):** quando o WhatsApp do responsável escreve (por exemplo, o comprovante), a conversa é ligada ao paciente dele em vez de criar um paciente novo; o comprovante entra na cobrança aberta do paciente como antes. Só liga quando o número pertence a exatamente um paciente (irmãos com o mesmo responsável ficam sem ligação automática). Recebimentos e o CSV mostram o "Responsável financeiro" do paciente (nome atual, não histórico).
- **Exclusão a pedido do responsável (migration `20270122000000`):** na ficha, "Excluir dados do responsável (LGPD)" (Administrador e Gerente, auditado como `leads.guardian_erase`) apaga nome, CPF, telefone, e-mail e autorização do responsável. O paciente, as consultas e os registros financeiros ficam, e as cobranças voltam a ir ao paciente.
- **Não feito:** mais de um responsável por paciente.
