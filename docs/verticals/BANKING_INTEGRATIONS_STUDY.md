---
title: "Processo financeiro de geração e envio de QR Pix"
template: solution-design
version: 1.0.0
category: decisions
status: final
created: "2026-12-15"
updated: "2026-12-15"
sources:
  - "CRM repository, branch codex/ofx-bank-statement-assist, commit b454051dffa5e894db12946781ba4b859a186fcf"
  - "CRM origin/main, commit 058927609c699e876c1080898083504eb23f11c3"
  - "Bradesco Developers portal; request returned HTTP 503 on 2026-12-15"
  - "Open Finance Brasil developer area; request returned HTTP 403 on 2026-12-15"
---

# Processo financeiro de geração e envio de QR Pix

> **Atualização de 23/12/2026:** por decisão do proprietário, o fluxo de colar no CRM um código Pix gerado no banco (solicitação ao Financeiro, contas recebedoras e validação do código) foi **removido da aplicação**. O Pix de cobrança é gerado pelo CRM (estático, com TxID próprio) e conferido por extrato OFX. Este documento fica como histórico do estudo; as tabelas e funções de banco dessa solicitação continuam no esquema, sem uso; o código que as lia também foi removido. Ver [BANKING_INTEGRATION_WAVE2_STUDY.md](BANKING_INTEGRATION_WAVE2_STUDY.md).

## Table of Contents

- [Resumo executivo](#resumo-executivo)
- [Problema e restrições](#problema-e-restrições)
- [Opções avaliadas](#opções-avaliadas)
- [Solução proposta para a primeira onda](#solução-proposta-para-a-primeira-onda)
- [Fluxo operacional e de dados](#fluxo-operacional-e-de-dados)
- [Operação e segurança](#operação-e-segurança)
- [Implantação e riscos](#implantação-e-riscos)
- [Custo e esforço](#custo-e-esforço)
- [Decisões para o desenvolvimento](#decisões-para-o-desenvolvimento)
- [Integração bancária na segunda onda](#integração-bancária-na-segunda-onda)
- [Fontes revisadas](#fontes-revisadas)

## Resumo executivo

A prioridade passa a ser organizar a operação do Financeiro, sem depender de conexão com banco. A primeira onda deve criar uma fila de solicitações Pix: o CRM calcula o valor devido; o Financeiro recebe a tarefa, escolhe a conta recebedora, gera a cobrança no canal bancário e registra o Pix copia e cola no CRM; o CRM valida e envia a cobrança ao paciente por WhatsApp. Depois, o Financeiro confere o crédito no banco e dá baixa.

O CRM já calcula saldos mensais, gera seu próprio QR Pix e permite que o Financeiro envie o código por WhatsApp. A nova demanda é diferente em três pontos: acompanhar uma solicitação persistente, aceitar o código Pix gerado pelo banco e enviar também a imagem QR. Hoje há apenas uma configuração de recebedor Pix, e a mensagem enviada pelo CRM contém o código copia e cola, sem imagem QR.

Recomendo manter as duas formas de preparar o Pix: registrar um código criado manualmente no banco na primeira onda e preservar a geração existente do CRM como alternativa. A integração bancária para importar créditos fica para a segunda onda. O CRM nunca confirma pagamento apenas porque enviou um QR, recebeu um comprovante ou leu seu conteúdo.

## Problema e restrições

### O que o produto já faz

1. **Saldos mensais:** a tela lista por paciente consultas realizadas e ainda em aberto a partir da data configurada. Registros incompletos vão para revisão.
2. **QR gerado pelo CRM:** Financeiro/Admin seleciona “Gerar Pix para enviar”. O servidor calcula o total, cria o código Pix fixo a partir de chave, nome e cidade configurados e salva a cobrança.
3. **Envio atual:** o cartão mostra QR e código copia e cola. O botão de WhatsApp envia texto com o código após confirmação do número e autorização do contato. A API oficial depende da janela de atendimento; em certos casos o CRM prepara um link para envio manual.
4. **Baixa:** Financeiro/Admin compara o crédito no banco e confirma o valor integral no CRM. O comprovante ou o envio da mensagem não dão baixa.

Esse fluxo está em [Saldos mensais](../../src/components/financeiro/MonthlyBalanceContent.tsx), [geração manual](../../src/components/financeiro/IssueMonthlyPixButton.tsx), [cartão do Pix e envio](../../src/components/financeiro/MonthlyPixChargeCard.tsx), [montagem do código Pix](../../src/config/pix.ts), [serviço de pagamentos](../../src/services/MonthlyBillingPreviewService.ts) e [WhatsApp](../../src/services/WhatsAppService.ts).

### Lacunas para o processo solicitado

- A lista atual inicia o trabalho, mas não registra uma solicitação atribuída, aceita, devolvida ou concluída pelo Financeiro.
- A cobrança só é persistida quando o CRM gera o código; não há entrada para código Pix criado no banco.
- Há um único recebedor Pix nas configurações mensais; não há perfis para cadastrar, ativar e desativar Bradesco e outros bancos.
- O envio existente compartilha o copia e cola em texto. Ainda não envia a imagem QR como mídia.
- A alternativa de envio manual não registra de forma consistente se o operador efetivamente enviou a mensagem.

### Regras confirmadas

- O total usa consultas realizadas e ainda em aberto, incluindo atendimentos particulares e coparticipação ativa conforme o valor configurado.
- O vencimento é individual; o padrão é dia 5.
- O paciente faz o Pix manualmente. A equipe Financeira confere o recebimento no banco antes de dar baixa.
- A primeira onda não consulta, autentica nem envia operações ao banco. Não oferece débito automático.

## Opções avaliadas

| Opção | Vantagens | Custos e riscos | Adequação |
| --- | --- | --- | --- |
| Continuar com o QR gerado pelo CRM | Já funciona; menos passos manuais; o CRM conhece o valor e o identificador. | Não cobre a geração pelo canal bancário; usa o recebedor Pix único atual. | Manter como alternativa, sem retirar o fluxo existente. |
| Solicitação no CRM e QR gerado manualmente no banco | Não exige API bancária; o Financeiro escolhe a conta usada; registra quem fez cada etapa. | A equipe alterna entre CRM e banco; digitação incorreta, vencimento e cancelamento exigem validações e trilha de auditoria. | **Recomendada para a primeira onda.** |
| Conexão bancária direta ou agregador | Pode reduzir trabalho manual e trazer movimentos bancários ao CRM. | Exige contratação, credenciais, autorização e homologação; disponibilidade e custos ainda não confirmados. | Segunda onda, após definir e medir a rotina manual. |

## Solução proposta para a primeira onda

### Fila do Financeiro

Aproveitar **Saldos mensais** como ponto de entrada operacional. Para cada saldo elegível, mostrar paciente, telefone, consultas incluídas, valor exato, vencimento e situação da solicitação. Registros que exigem revisão não podem gerar tarefa confirmável.

A fila deve separar estes estados, sem confundir envio com pagamento:

| Estado da solicitação | Ação seguinte |
| --- | --- |
| Aguardando Financeiro | Revisar paciente, itens, total e vencimento; escolher uma conta de recebimento. |
| Aguardando código Pix | Financeiro gera uma cobrança no banco e cola o Pix copia e cola no CRM. |
| Revisão do código | CRM mostra valor e recebedor extraídos; Financeiro resolve incompatibilidade ou código inválido. |
| Pronta para envio | Código validado; Financeiro revisa a mensagem e autoriza o envio. |
| Enviada | Guardar meio, horário, operador e resultado; manter pagamento em aberto. |
| Falha ou envio manual pendente | Mostrar o motivo e orientar a conferência da conversa antes de nova tentativa. |
| Paga | Financeiro confirma o crédito integral após consultar o banco. |
| Cancelada ou expirada | Financeiro interrompe o envio e registra o motivo; nova solicitação exige outro código. |

Uma solicitação aberta deve apontar para o conjunto congelado de consultas e o total calculado. Antes de aceitar o código bancário, o CRM compara novamente o estado das consultas. Se o saldo mudou, a solicitação volta para revisão e não pode ser enviada pelo valor antigo.

### Contas de recebimento configuráveis, sem conexão

Criar uma lista de perfis de recebimento por organização. Cada perfil guarda instituição, apelido da conta, chave Pix, favorecido, cidade e estado ativo/inativo. Administrador pode adicionar, editar, definir o perfil padrão e desativar perfis. O Financeiro escolhe o perfil em cada solicitação.

Desativar um perfil impede novas solicitações para aquela conta e preserva cobranças e auditoria antigas. Migrar a chave Pix atual para um perfil padrão, sem alterar cobranças existentes. Não guardar senha bancária, token, certificado ou segredo nesta onda.

Cadastrar Bradesco ou outro banco configura o destino e o rótulo operacional; não cria conexão técnica. Cada conexão real exige trabalho da segunda onda.

### Registro e validação do Pix bancário

Preferir a colagem do Pix copia e cola fornecido pelo banco. O CRM deve:

- Validar estrutura Pix, CRC e moeda BRL.
- Comparar o valor do código com o total da solicitação.
- Comparar a chave ou o recebedor com o perfil escolhido quando o payload contém esses dados.
- Mostrar paciente, banco/conta, valor, vencimento e validade extraídos antes de habilitar o envio.
- Rejeitar valor divergente, código inválido, perfil incompatível, código expirado ou payload já associado a outra cobrança aberta.
- Guardar o payload validado e a origem manual; renderizar uma imagem QR a partir dele para mostrar e enviar.
- Revisar o limite atual de tamanho do payload persistido antes da migração; aceitar códigos bancários maiores somente com um limite máximo explícito.

A primeira versão deve exigir o código copia e cola. Se o banco só entregar uma imagem, aceitar esse caso após um decodificador ler o QR e aplicar as mesmas validações. Não usar OCR para inferir valores financeiros. Código ilegível permanece em revisão.

O CRM mantém a geração atual como alternativa. O Financeiro escolhe a origem e confirma qual fluxo usou.

### Envio ao paciente

Enviar ao WhatsApp uma mensagem com a imagem QR e o código copia e cola no texto. Incluir paciente, total, vencimento e instrução para enviar o comprovante. Permitir revisar a mensagem antes do envio.

Respeitar as regras da conexão WhatsApp configurada. Registrar cada tentativa com solicitação, operador, horário, canal e resultado. Se a API oficial não puder enviar fora da janela permitida, preparar o fluxo manual com QR e código; manter o estado “aguardando envio manual” até o operador confirmar. Repetições devem detectar mensagem já enviada ou tentativa inconclusiva e pedir conferência da conversa.

## Fluxo operacional e de dados

```mermaid
sequenceDiagram
    participant CRM
    participant Finance as Financeiro
    participant Bank as Aplicativo ou portal bancário
    participant Patient as Paciente
    CRM->>Finance: Coloca saldo elegível na fila
    Finance->>CRM: Confere paciente, consultas, valor e conta
    Finance->>Bank: Gera cobrança Pix no banco
    Bank-->>Finance: Devolve Pix copia e cola
    Finance->>CRM: Cola o código na solicitação
    CRM->>CRM: Valida estrutura, valor, recebedor e validade
    CRM-->>Finance: Exibe QR e mensagem para revisão
    Finance->>CRM: Autoriza envio e confirma telefone
    CRM->>Patient: Envia imagem QR e código Pix
    Patient-->>Bank: Paga manualmente
    Patient-->>CRM: Envia comprovante pelo WhatsApp
    Finance->>Bank: Confere o crédito no banco
    Finance->>CRM: Confirma recebimento integral
```

A tabela atual de cobranças conserva payload e consultas incluídas. O desenvolvimento deve revisar se estados de tarefa e envio ficam nessa tabela ou em eventos relacionados. Manter histórico imutável e impedir que reenvio ou reabertura altere valor, paciente ou consultas da cobrança original.

## Operação e segurança

- **Permissões:** Administrador configura perfis de recebimento. Financeiro/Admin geram solicitações, registram códigos, enviam e confirmam crédito.
- **Segredos:** a primeira onda não pede credenciais do banco. Proteger chaves Pix no servidor e limitar acesso aos usuários autorizados.
- **Isolamento:** toda conta, solicitação, payload, evento e mensagem fica vinculada à organização. O servidor valida permissão, organização e cobrança antes de cada ação.
- **Integridade:** gravar valor em centavos e validar payload no servidor. Não confiar em total, conta ou paciente enviados pelo navegador.
- **Duplicidade:** uma solicitação não aceita o mesmo payload para mais de uma cobrança aberta. Uma tentativa de WhatsApp usa idempotência e impede reenvio cego após timeout.
- **Auditoria:** registrar quem aceitou o código, perfil usado, operador do envio e responsável pela confirmação, com horário e motivo de cancelamento.
- **Pagamento:** QR enviado, resposta do WhatsApp e comprovante recebido não confirmam crédito. A conferência bancária seguida de confirmação Financeira altera a baixa.
- **Privacidade:** guardar apenas metadados necessários; manter comprovantes no bucket privado existente; não enviar extrato bancário a modelos de IA.

## Implantação e riscos

| Etapa | Entrega | Critério de conclusão |
| --- | --- | --- |
| 1. Base de recebimento | Perfis de bancos/contas configuráveis e migração da chave Pix existente para o perfil padrão. | Vários perfis podem ser adicionados e desativados; cobranças antigas continuam legíveis. |
| 2. Solicitações financeiras | Fila com estados, saldo congelado e ação de revisão. | Registros incompletos não geram tarefa; saldo alterado volta à revisão. |
| 3. QR manual | Colagem e validação de payload Pix bancário; exibição do QR e código. | Código inválido, valor errado, destinatário incompatível e repetição não chegam ao envio. |
| 4. Envio pelo CRM | WhatsApp envia imagem QR e código, com registro de tentativa e fallback manual. | Operador vê enviado, falha ou envio manual pendente; nova tentativa não duplica silenciosamente. |
| 5. Piloto Financeiro | Operar com uma conta Bradesco e dados controlados; equipe confere os créditos no banco. | Financeiro valida a fila, retrabalho e registro das confirmações. |
| Segunda onda | Consultar créditos por API ou agregador e sugerir conciliação. | Iniciar após documentação, acesso, condições comerciais e segurança aprovados. |

| Risco | Controle |
| --- | --- |
| Código colado para outro paciente ou com total errado | Revalidar organização, conta, destinatário e total antes do envio. |
| QR criado no banco expira ou é cancelado | Registrar validade; interromper envio após expiração; solicitar código novo e marcar o anterior cancelado. |
| Banco fornece QR sem valor ou chave verificável | Bloquear envio e encaminhar para revisão; usar o fluxo interno validado se aprovado. |
| API envia, mas CRM perde a resposta | Marcar envio inconclusivo e conferir a conversa antes de repetir. |
| Financeiro confirma usando somente comprovante | Exigir confirmação explícita da conferência no extrato. |
| Remoção de conta apaga histórico | Desativar perfil e preservar payloads, cobranças e eventos históricos. |

## Custo e esforço

A primeira onda não exige contratação de API bancária nem tarifa por consulta de extrato. O trabalho concentra-se em persistir a fila, administrar múltiplos destinos Pix, validar códigos, enviar mídia pelo WhatsApp e registrar tentativas com segurança.

A implementação deve confirmar como cada conexão WhatsApp envia mídia. O prazo depende dessa revisão e do formato que o banco fornece. A segunda onda adiciona credenciamento, autenticação bancária, sincronização e suporte a conexões.

## Decisões para o desenvolvimento

| Decisão | Direção proposta |
| --- | --- |
| Prioridade | Fila Financeira → QR Pix → envio CRM → conferência manual. |
| QR da primeira onda | Financeiro gera no banco e cola o Pix copia e cola no CRM; CRM valida e renderiza a imagem. |
| Destinatários Pix | Múltiplas contas por organização, com instituição, apelido, chave, favorecido e cidade; sem credenciais bancárias. |
| Mensagem ao paciente | Enviar a imagem QR e o código copia e cola; manter envio manual quando a API não puder enviar. |
| Confirmação | Financeiro confere o crédito e confirma manualmente; comprovante e mensagem não dão baixa. |
| Conexão API | Adiar para a segunda onda. |

## Integração bancária na segunda onda

A segunda onda poderá importar créditos e sugerir conciliação, reutilizando perfis de recebimento e histórico de solicitações. Ela não muda o processo de pagamento do paciente sem decisão posterior.

Nesta pesquisa, o portal público de desenvolvedores do Bradesco respondeu HTTP 503 e a área de desenvolvedores do Open Finance Brasil respondeu HTTP 403 em 2026-12-15. Esses resultados descrevem o acesso desta pesquisa, não a disponibilidade comercial dos serviços. Antes da segunda onda, confirmar com o Bradesco documentação aplicável à conta, credenciamento, autenticação, homologação, identificadores Pix, limites, suporte e tarifas. Nenhuma capacidade ou preço bancário foi presumido.

## Fontes revisadas

- [Configuração de pagamento](../../src/config/payment.ts): mantém hoje um recebedor Pix mensal.
- [Configurações de pagamento](../../src/components/settings/PaymentSettings.tsx): permite configurar chave, favorecido e cidade.
- [Montagem do payload Pix](../../src/config/pix.ts): monta código BR Code de valor fixo.
- [Tela Saldos mensais](../../src/components/financeiro/MonthlyBalanceContent.tsx): lista saldos e inicia geração.
- [Serviço de cobrança mensal](../../src/services/MonthlyBillingPreviewService.ts): revalida saldo e persiste o código.
- [Cartão da cobrança Pix](../../src/components/financeiro/MonthlyPixChargeCard.tsx): mostra QR e código, autoriza envio por WhatsApp e confirma crédito.
- [Envio WhatsApp](../../src/services/WhatsAppService.ts): envia texto com Pix copia e cola pelo caminho disponível.
- [Migração de cobranças Pix](../../supabase/migrations/20261227000000_platform_monthly_pix_charges.sql): registra cobranças e consultas incluídas.

## Premissas para acompanhamento

- O Financeiro gera o QR no aplicativo/portal bancário e fornece o Pix copia e cola ao CRM. Se o banco só fornecer imagem, a solicitação aguarda suporte à leitura do QR.
- O Financeiro continua responsável pela conferência do crédito e pela baixa manual durante o piloto.
- O cadastro de bancos da primeira onda escolhe conta recebedora e organiza a operação. Credenciais e consulta de extrato ficam fora dessa onda.

## Estado da implementação — 2026-12-15

O fluxo local de primeira onda foi implementado na branch `codex/pix-finance-qr-workflow`: perfis recebedores por organização em `app_settings`, solicitação persistente com snapshots de consultas e recebedor, validação offline de Pix estático com limite de 512 caracteres, QR a partir do payload aceito, entrega manual com QR e texto, pendência de confirmação do envio manual e confirmação financeira separada.

A migration `20270101000000_platform_monthly_pix_requests.sql` cria as tabelas privadas da fila e das entregas, vincula a cobrança existente e protege o registro/baixa com RPCs service-role-only. **A migration ainda não foi aplicada**; a função de código bancário só estará operacional depois do gate de migration e revisão do SQL no ambiente descartável. Nenhum provider, banco hospedado ou cliente foi chamado durante a implementação.

O validador aceita somente código estático BR Code BRL com valor fixo, CRC correto e chave/nome compatíveis com o snapshot. Não consulta URLs, decodifica imagem, acessa extrato ou reconhece pagamento. A emissão Pix do CRM e o remetente automático mensal permanecem separados. Integração bancária, códigos dinâmicos, QR enviado somente como imagem, pagamentos parciais e estornos seguem fora desta onda.
