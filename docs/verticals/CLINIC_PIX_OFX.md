# Clínica — conciliação Pix com extrato OFX

## Regras de produto já decididas

- O Pix do paciente soma consultas realizadas e ainda em aberto. Consultas anteriores ao marco futuro de adoção da Agenda do CRM ficam fora da emissão automática e seguem cobrança manual.
- O vencimento pode variar por paciente; o padrão é dia 5.
- Paciente particular e paciente com coparticipação ativa e valor preenchido podem receber cobrança Pix. No convênio, o valor cadastrado é o valor que a clínica recebe; a coparticipação ativa é cobrada do paciente pelas regras de Pix.
- O Financeiro confere o crédito no banco antes de dar baixa. QR enviado, comprovante e leitura automática não confirmam pagamento.
- A primeira etapa bancária usa extrato OFX importado pelo Financeiro. Conexão direta ao Bradesco ou a outros bancos fica para uma segunda onda.
- A clínica precisa poder cadastrar várias instituições e contas desde a primeira versão. Desativar uma conta impede novos extratos e preserva os anteriores.
- O arquivo OFX original é retido por cinco anos desde a importação; ao vencer o prazo, o cron remove somente o arquivo e preserva metadados e lançamentos para auditoria. Falhas de remoção permanecem elegíveis para nova tentativa.

## Fluxo OFX implementado nesta branch

1. Financeiro/Administrador cadastra banco e apelido de cada conta da organização.
2. Seleciona uma conta e importa um arquivo OFX/QFX de até 2 MB, com até 500 lançamentos e moeda BRL. O arquivo não pode conter mais de um extrato de conta.
3. O servidor confere formato, moeda, datas e tamanho, calcula SHA-256, armazena o arquivo completo no bucket privado `pix-bank-statements` e persiste os créditos positivos e suas referências.
4. Reimportar o mesmo arquivo para a mesma conta é idempotente. Os créditos aparecem no relatório do período e sugerem cobranças por TxID e valor ou, com aviso, somente pelo valor.
5. A pessoa do Financeiro abre o OFX privado, confere o crédito no banco e confirma manualmente. A transação de banco e a cobrança são ligadas no mesmo RPC; o banco rejeita valor divergente, crédito já usado ou cobrança que não esteja aberta. A baixa continua usando as verificações item a item existentes.

Metadados persistidos: organização, conta, nome original sanitizado, hash, tamanho, período, data e usuário da importação, contagens de lançamentos e créditos, valor/data/tipo/referência dos créditos e vínculo/usuário/hora da conciliação.

O bucket e as tabelas são privados e têm acesso apenas de `service_role`; as ações e a criação de URL assinada de 120 segundos exigem `billing:confirm` (Financeiro/Administrador). Não há chave, senha, token ou certificado bancário. O arquivo e a referência bancária não são enviados a IA.

## Privacidade da IA em organizações clínicas

Não existe ainda uma etapa capaz de remover com segurança a identidade e o conteúdo sensível de áudio e texto livre. Por isso, esta branch faz bloqueio no servidor para organizações clínicas (funil de psicologia ou espaço de trabalho de atendimento): conversas da recepção, respostas do agente, resumos, texto livre e áudio não são enviados a IA externa. A transcrição de áudio clínico é bloqueada mesmo fora dessa classificação. O teste de conexão do provedor usa somente uma frase fixa e não inclui dados de pacientes.

Áudios clínicos já recebidos continuam no bucket privado e podem ser ouvidos por usuários autorizados; recebem o estado `privacy_blocked` quando não são transcritos por essa política. Isso não substitui a definição de retenção clínica, ainda pendente.

A leitura de comprovante Pix continua sendo uma operação financeira separada: a equipe financeira precisa marcar confirmação explícita antes de enviar a imagem ao provedor configurado. Esse fluxo existente extrai somente valor/data/identificadores e não dá baixa. O extrato OFX completo nunca é enviado a IA.

## Migrations e estado de liberação

- `20270102000000_platform_pix_ofx_reconciliation.sql`: contas, importações e transações OFX, bucket privado e confirmação atômica da conciliação.
- `20270103000000_platform_clinic_ai_privacy_status.sql`: estado de transcrição `privacy_blocked`.
- As migrations estão nesta branch e **ainda não foram aplicadas ao Supabase**. A tela de conciliação informa quando a primeira migration falta.
- A branch está baseada na publicação `947f140`. As alterações locais do antigo checkout OFX e do checkout comercial não foram modificadas.

## Pendências que dependem da clínica

- Definir e configurar a data efetiva de corte para a Agenda do CRM.
- Cadastrar os dados Pix reais e escolher quais contas devem aparecer; a integração direta com o Bradesco segue explicitamente para a segunda onda.
- Configurar autorização individual para envio automatizado no WhatsApp e confirmar telefone/conta da clínica antes de qualquer ativação.
- Definir regra para pagamento parcial, estorno, cancelamento e vencimento/expiração de Pix estático.
- Definir o prazo de retenção para dados clínicos e anexos financeiros. A branch não inventa nem apaga prazos.
- A etapa de desidentificação clínica verificável continua pendente; até ela existir, a IA externa fica bloqueada para conteúdo clínico.
- Revisão visual humana após aplicar migrations e revisão de segurança/fluxo antes de liberar em produção.

## Requisito para a próxima rodada de implantação

Depois que o paciente enviar o comprovante, o Financeiro deve conferir o crédito no banco e dar baixa no CRM. Somente após essa baixa confirmada o sistema deve gerar e enviar ao paciente um recibo de pagamento, preferencialmente pelo WhatsApp, registrar a tentativa e o resultado da entrega e impedir envios duplicados. Receber ou ler o comprovante não dispara o recibo nem confirma o pagamento. Antes de implementar, definir se o documento é um recibo simples de quitação ou um documento fiscal.

Se a cobrança Pix permanecer em aberto após o vencimento, o CRM deve enviar lembrete ao paciente por WhatsApp. Cada envio deve verificar novamente que a cobrança segue sem baixa, respeitar o consentimento do paciente, registrar tentativa e entrega e evitar duplicação; parar os lembretes assim que o pagamento for baixado. Cadência, período de carência, quantidade máxima e modelo da mensagem ficam para definição antes de ativar o fluxo.

## Ciclo de recibo e lembrete aprovado

O recibo será simples, de quitação, sem caráter fiscal, e só será criado depois da confirmação explícita da baixa pelo Financeiro/Admin. A baixa não depende do envio: erro de entrega mantém a cobrança paga e deixa a tentativa disponível para revisão/reenvio seguro. Comprovante, leitura automática e sugestão OFX nunca criam recibo nem confirmam pagamento.

Para cobrança ainda aberta, o lembrete único vence em D+1. O fluxo pausa enquanto houver comprovante Pix ou crédito OFX aguardando conferência. Antes de reservar e imediatamente antes de enviar, o servidor confere novamente status aberto, autorização atual, telefone igual ao autorizado e disponibilidade do novo código Pix gerado pelo Financeiro. O código da cobrança anterior não é reutilizado. A cadência não se repete automaticamente.

No painel Saldos mensais, Financeiro/Admin pode registrar o código estático novo emitido no banco para o lembrete em revisão. O servidor confere valor, chave, favorecido e cidade contra uma conta Pix ativa da organização e rejeita o mesmo código da cobrança anterior. A liberação não força o envio: o cron revalida cobrança, prova, crédito OFX, telefone e consentimento; sem janela WhatsApp aberta (ou template elegível), mantém o item em revisão. Não há integração de geração automática com banco.

Mensagens fora da janela usam modelos aprovados no WhatsApp Manager. O lembrete reutiliza o modelo de cobrança Pix de cinco parâmetros já configurado em Pagamentos. O recibo tem configuração Meta separada, com três parâmetros: nome do paciente, valor e data da baixa. Até que cada nome/idioma aprovado esteja configurado e a Meta aprove o modelo, mensagens fora da janela ficam em revisão.

O interruptor de envio automático de WhatsApp em Pagamentos controla tanto as novas cobranças quanto os lembretes D+1. Desligá-lo suprime lembretes já enfileirados antes de qualquer chamada ao provedor.

Recibos e lembretes precisam de chave idempotente e estado persistido por tentativa. Se o provedor puder ter aceitado a mensagem sem confirmação persistida no CRM, o estado fica para reconciliação humana e não há retry cego. Fora da janela de 24 horas, somente um modelo aprovado pode ser usado; sem modelo, a mensagem fica em revisão sem chamada ao provedor. Nenhum envio para pacientes reais deve ocorrer durante QA.
