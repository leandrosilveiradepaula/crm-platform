# Estudo: integração bancária (segunda onda)

Estudo de 23/12/2026, sobre o `main` após a PR #108. Complementa o [estudo da primeira onda](BANKING_INTEGRATIONS_STUDY.md). Feito por um único agente, sem verificação cruzada. **Nenhum código foi escrito e nenhum banco foi contatado.**

**Limite da pesquisa.** A busca web devolveu trechos e índices de documentos (Bradesco, Banco Central, Sicredi, Efí), não as especificações completas. Cada afirmação sobre o exterior vem marcada como **confirmada** (apareceu em fonte oficial ou de banco), **parcial** (resumo ou fonte comercial) ou **não confirmada**. Custos, prazos de credenciamento e disponibilidade para a conta da clínica **não foram encontrados**: dependem de contato com o banco.

## 1. Onde estamos

| Etapa | Hoje | Quem faz |
|---|---|---|
| Gerar o Pix | Pix **estático** (BR Code de valor fixo) do CRM, ou código gerado no banco e registrado no CRM, validado offline | CRM / Financeiro |
| Enviar ao paciente (ou ao responsável financeiro) | WhatsApp, com consentimento, manual ou automático | CRM |
| Saber que pagaram | Importar **extrato OFX**, conferir a sugestão (TxID ou valor) e confirmar uma a uma | Financeiro |
| Pagamento parcial e devolução | Crédito OFX menor que a cobrança vira parcial; devolução em parcelas com comprovante | Financeiro |

O CRM nunca confirma pagamento sozinho: a sugestão do OFX e o comprovante do paciente só orientam a conferência.

## 2. O que a integração poderia resolver

1. **Entrada de créditos sem arquivo:** receber a confirmação do banco em vez de importar OFX.
2. **Cobrança com identificador:** gerar o Pix já com `txid` próprio, de modo que o crédito aponte sozinho para a cobrança.
3. **Recorrência mensal:** Pix Automático, em que o paciente autoriza uma vez e o banco debita nas datas combinadas.

São três necessidades diferentes, com caminhos e riscos diferentes. Dá para fazer só a 1, só a 2 ou as duas, sem a 3.

## 3. O que se sabe do exterior

- **API Pix padronizada pelo Banco Central** (confirmada nos guias de Bradesco, Sicredi e Efí): cobrança imediata `cob` (criar com `txid` do cliente via `PUT /cob/{txid}` ou gerado pelo PSP, revisar, consultar, listar), cobrança com vencimento `cobv`, e **webhook** por chave Pix (`/webhook/{chave}`: configurar, consultar, cancelar). Não consegui abrir o texto do Manual de Padrões do Banco Central; o formato do callback e a obrigatoriedade dos campos ficam **não confirmados**.
- **Bradesco** (confirmada parcialmente): o layout publicado lista cobrança imediata, cobrança com vencimento e operações de webhook; a comunicação usa **mTLS** e o cliente precisa de certificado, com renovação combinada com o suporte do banco. Não consegui ler o procedimento de credenciamento nem a lista completa de cifras.
- **Webhook com mTLS** (parcial): outros bancos exigem que o servidor que recebe valide o certificado do banco. Um tópico da comunidade da Vercel trata de receber webhook que exige mTLS, o que sugere que **o receptor na Vercel pode não servir diretamente**; li só o título, **não confirmado**.
- **Repetição de notificações** (não confirmada em fonte oficial): tutoriais dizem que o mesmo aviso pode chegar mais de uma vez. O desenho deve ser idempotente de qualquer forma.
- **Pix Automático** (parcial, guia do Banco Central e imprensa): o pagador autoriza uma recorrência no app do banco; o recebedor envia a cobrança dentro do ciclo; se falhar, há novas tentativas nos dias seguintes; **o débito é sempre integral, sem pagamento parcial**; cancelar a autorização cancela a recorrência. Datas de obrigatoriedade divergem entre fontes (16/06/2025 início; 13/10/2025 e 01/01/2026 como prazos de adequação). Fluxos por Open Finance (por exemplo, a "jornada sem redirecionamento" do Iniciador) aparecem em conteúdo parcialmente patrocinado; **não confirmei** adequação a clínicas.

## 4. Opções

| Opção | O que resolve | Pontos a favor | Riscos e desconhecidos |
|---|---|---|---|
| **A. Manter OFX** (status quo) | Nada novo | Já funciona, sem credencial nem custo; testado | Conferência manual diária |
| **B. API Pix direta no Bradesco** | 1 e 2 | Sem intermediário; mesma conta | Credenciamento, certificado mTLS e homologação com o banco (prazos e custos desconhecidos); receptor mTLS fora da Vercel; um banco só |
| **C. PSP / agregador com API Pix** (por exemplo Efí, Asaas, Sicredi: têm documentação pública de cobrança e webhook) | 1 e 2, às vezes 3 | Documentação aberta; menos burocracia; pode dar webhook sem mTLS próprio | Tarifa por cobrança (não pesquisada); o dinheiro passa a cair em outra conta ou em conta de pagamento; mais um fornecedor com dados de pacientes |
| **D. Open Finance / Pix Automático por iniciador** | 3 | Recorrência sem o paciente digitar Pix todo mês | Menos maduro na evidência; sem pagamento parcial; mudança de comportamento do paciente; adequação a clínica não confirmada |

Opção A **mais** melhorias de conferência (ex.: atalho "pagar por txid") continua sendo a que menos expõe a clínica enquanto o sistema está em desenvolvimento e sem data inicial.

## 5. Como encaixaria no CRM

Reaproveita o que existe, sem mudar regra financeira:

- **TxID já é o elo.** A sugestão do OFX usa o TxID; com `cob` próprio, o `txid` da cobrança viria no aviso do banco e a confirmação chamaria as mesmas funções de banco (`confirm_monthly_billing_pix_charge_from_ofx`, `record_partial_pix_from_ofx`) em vez de depender do arquivo. Um crédito de valor diferente continua virando parcial ou revisão, nunca baixa automática por padrão.
- **Pix dinâmico exige valor exato** (cobrança `cob` com valor fixo); parcial pelo celular do paciente deixa de ser possível naquele código, ao contrário do estático. Hoje o parcial é aceito porque o código estático permite qualquer valor.
- **Idempotência por identificador do crédito** (`endToEndId` ou equivalente), como já se faz com o `FITID` do OFX; aviso repetido não pode baixar duas vezes.
- **Segredos.** Certificado e chaves por organização, nunca no repositório nem no banco em claro; precisam de cofre (variáveis protegidas da hospedagem ou cofre de segredos). Exige aprovação de custo e acesso, conforme as regras do projeto.
- **Receptor do webhook.** Uma rota própria, com validação do certificado ou assinatura, limite de taxa e registro de cada aviso bruto (sem dados pessoais além do necessário). Se o banco exigir mTLS, provavelmente será um serviço pequeno separado da aplicação.
- **Responsável financeiro.** O nome do pagador no aviso pode ser o responsável; o vínculo continua pelo `txid`, não pelo nome.
- **LGPD.** O aviso traz nome e CPF/CNPJ de quem pagou (dado pessoal); definir retenção e acesso (`billing:view`) antes de gravar.

## 6. Fases propostas (se houver decisão)

0. **Decisão e consulta** (sem código): escolher B, C ou D e perguntar ao banco/PSP o que falta saber (seção 7).
1. **Sandbox**: receptor de aviso, cobrança `cob` de teste, replay e idempotência em banco descartável, sem dinheiro real.
2. **Piloto**: uma organização, uma conta, valores baixos, conferência manual ainda obrigatória ao lado do automático.
3. **Confirmação assistida** e só depois qualquer baixa sem clique, se o Financeiro aprovar.
4. **Pix Automático** apenas se a clínica quiser cobrar mensalidade por recorrência.

## 7. Perguntas ao banco ou fornecedor (a confirmar antes de qualquer código)

1. A conta PJ da clínica tem API Pix (cobrança imediata, vencimento e webhook)? Qual o processo, o prazo e o custo de credenciamento e de certificado?
2. O webhook exige mTLS? É possível um intermediário que valide e repasse ao CRM?
3. Qual a tarifa por cobrança e por crédito recebido, e há ambiente de testes?
4. Quais dados do pagador vêm no aviso (nome, CPF/CNPJ, `endToEndId`)?
5. Reenvio de avisos: política de repetição e janela de consulta para recuperar avisos perdidos?
6. Pix Automático: o banco/PSP oferece como recebedor, e como lida com falha e cancelamento?

## 8. Decisões que são suas

| Decisão | Efeito |
|---|---|
| Vale integrar agora, ou ficar em OFX até haver data de início? | Define se este estudo vira trabalho ou fica guardado |
| Banco único (Bradesco) ou aceitar intermediário (PSP)? | B ou C |
| Quer recorrência (Pix Automático) para mensalidade? | Inclui ou não a opção D |
| Aprovação de custos e de guarda de certificados | Sem isso não há credencial real, só sandbox |

## 8b. Decisão do proprietário (23/12/2026)

Sem API do banco, o Pix de cobrança é **gerado pelo próprio CRM** (Pix estático de valor fixo, com a chave cadastrada em Configurações de pagamento e TxID próprio). A conferência do pagamento segue pelo extrato OFX. A colagem de código gerado no banco foi removida (tela, ações, configuração de contas recebedoras, leitura das solicitações e ramos de envio ligados a elas); as tabelas, colunas e funções de banco dessa solicitação continuam no esquema, sem uso. Não foram apagadas porque a coluna `monthly_billing_charges.source_request_id` é citada em funções de dez migrations; apagar exigiria reescrevê-las. Integração bancária, Pix dinâmico e Pix Automático ficam fora do escopo até nova decisão.

## 9. Fontes

- [Layout API Pix (Bradesco)](https://wspf.banco.bradesco/wsValidadorUniversal/Content/Pdf/Layout_API_PIX.pdf) e [API Pix 2.0.0 (Bradesco)](https://banco.bradesco/pix/assets/docs/api_pix_200.pdf): operações de cobrança e webhook; lidas só em trecho.
- [Manual de Padrões para Iniciação do Pix (Banco Central)](https://www.bcb.gov.br/content/estabilidadefinanceira/pix/Regulamento_Pix/II_ManualdePadroesparaIniciacaodoPix.pdf): citado pela busca; não li o texto.
- [Guia técnico API Pix (Sicredi)](https://www.sicredi.com.br/media/produtos/filer_public/2026/01/13/guia_tecnico_integracoes_apipix.pdf) e [referência `cob` (Sicredi)](https://developers.sicredi.com.br/public/reference/cob): formato dos endpoints.
- [Webhooks da API Pix (Efí)](https://dev.efipay.com.br/en/docs/api-pix/webhooks/): comportamento de webhook e mTLS em outro PSP.
- [Guia do Pix Automático (Banco Central)](https://www.bcb.gov.br/content/estabilidadefinanceira/pix/guia_pix_automatico.pdf): jornadas de autorização, cancelamento e alteração; lido só em trecho.
- [Pix Automático explicado (Asaas)](https://blog.asaas.com/pix-automatico/), [Finsiders sobre Open Finance e Pix Automático](https://finsidersbrasil.com.br/conteudo-de-marca/como-o-pix-automatico-revoluciona-os-pagamentos-recorrentes/): fontes comerciais ou patrocinadas, usadas só como indício.
- [Receber webhook que exige mTLS (comunidade Vercel)](https://community.vercel.com/t/receber-webhook-e-necessita-de-mtls/26734): só o título foi visto.
