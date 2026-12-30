# Conciliação Pix por extrato OFX

Disponível em **Financeiro → Conciliação Pix**, para Administrador e Financeiro (`billing:confirm`). Quem só tem `billing:view` vê o relatório, sem contas, extratos ou créditos.

Requer as migrations `20270102000000_platform_pix_ofx_reconciliation.sql` e `20270205000000_platform_receipt_conference.sql`.

**Só o extrato dá baixa em um pagamento particular** (regra do proprietário, 29/12/2026). A clínica recebe apenas por Pix e não há botão de baixa manual em nenhuma tela, sem exceção; o banco também recusa ao servidor as funções antigas de baixa manual. Sem data de início da cobrança e chave Pix não existem cobranças, e portanto nada a confirmar (o pagamento antecipado da primeira consulta é a exceção: recebe Pix mesmo sem plano de pagamento).

## O que se faz

1. Cadastrar as contas bancárias da organização (banco e apelido). Contas podem ser desativadas, sem apagar histórico.
2. Importar um extrato OFX por vez, escolhendo a conta. O servidor exige extensão `.ofx` ou `.qfx`, até 2 MB, moeda BRL, um único extrato no arquivo e até 500 lançamentos.
3. Conferir as sugestões (TxID ou valor) e confirmar, uma a uma, no banco e depois no CRM. A confirmação liga o crédito à cobrança e dá a baixa na mesma transação.

4. Se um crédito foi ligado à cobrança errada, **Desfazer vínculo**, com o motivo (3 a 200 caracteres, registrado em `pix_ofx_unlinks`): o crédito volta a ficar livre e a cobrança e as consultas voltam a ficar em aberto. Recusado quando a cobrança já tem devolução, crédito do paciente, revisão, pedido ao banco ou código substituído; numa cobrança quitada em partes, desfaz-se primeiro o último recebimento.

**A sugestão nunca confirma sozinha.** Não há conexão bancária, credencial de banco nem baixa automática. O CRM sugere uma cobrança quando há um único candidato; a pessoa pode confirmar outro (inclusive em **Outra cobrança**), marcando que conferiu que o dinheiro é daquele paciente. Um Pix que chegou **até 30 dias antes** de a cobrança ser criada pode quitá-la, com mais uma marcação; antes disso é recusado. Um Pix único para várias cobranças: gerar uma única cobrança com as consultas e confirmar o crédito nela.

## Comprovante do paciente

O comprovante enviado pelo WhatsApp **nunca dá baixa**. Ele fica **aguardando extrato** (também sem cobrança em aberto) por até 60 dias, até o paciente ter um pagamento confirmado, e aparece ao lado das cobranças na conciliação. Foto ou PDF sem legenda não é capturado sozinho: a Recepção usa **Salvar como comprovante** na conversa (`leads:edit`; o arquivo continua visível só para o Financeiro).

Ao importar um extrato, cada comprovante com data dentro do período (menos o último dia do arquivo) e sem crédito do mesmo valor em até 3 dias gera o alerta **Comprovante sem crédito no extrato** para Financeiro e Administrador; comprovante de valor desconhecido não é julgado. Enquanto o paciente tem comprovante aguardando, o horário reservado por pagamento antecipado não é liberado.

## Créditos na tela

A tela lista os créditos lançados de 31 dias antes a 31 dias depois do período de vencimento filtrado (até 900) e as 20 últimas importações.

## O que é guardado

Somente créditos. **O arquivo OFX não é armazenado** (não há bucket, caminho, download nem expurgo) e débitos não são gravados.

| Registro | Dados |
|---|---|
| Importação | conta, hash SHA-256 do arquivo, nome sanitizado, tamanho, período, contagens, usuário e data |
| Crédito | valor, data, tipo, referência do banco (NAME, MEMO, REFNUM, CHECKNUM, FITID), FITID, contagem usada contra repetição, cobrança vinculada, tipo do vínculo, alertas dispensados, usuário e hora |
| Aparição | em quais importações cada crédito foi visto |

A referência do banco pode conter o nome do pagador e outros dados pessoais. O vínculo crédito → cobrança só é desfeito pelo botão acima, com o registro do motivo; ele só aponta para cobrança paga de mesmo valor, e o limite por dia nunca diminui.

## Um crédito nunca quita duas cobranças

As regras ficam no banco; importações, confirmações e desvínculos de uma organização são executados um de cada vez. Os dias das regras abaixo seguem o fuso da organização (`scheduling.timeZone`; America/Sao_Paulo quando ausente ou inválido), no banco e na tela. Há dois níveis: **bloqueio** (o crédito não pode ser usado) e **alerta** (pode, depois que a pessoa marca no diálogo que conferiu o banco; o alerta dispensado fica registrado).

**Identidade do crédito na conta:** data, valor e FITID. MEMO e NAME não entram, então reexportar o mesmo período com textos diferentes não cria outro crédito. Sem FITID, a identidade é data, valor e a ordem entre os lançamentos iguais do arquivo. O mesmo arquivo na mesma conta não grava nada de novo.

**FITID repetido no mesmo arquivo** com data, valor ou texto diferentes não identifica nada: esses lançamentos são lidos como se não tivessem FITID, a importação conta quantos foram e a tela avisa. Uma repetição idêntica é lida uma vez só.

| Situação | Tratamento |
|---|---|
| Crédito já vinculado | bloqueio |
| Crédito anterior à criação da cobrança | até 30 dias: aceito com a marcação de que foi conferido (registrada); mais de 30 dias: recusado |
| Banco gerou outro FITID, ou exportou sem FITID, na mesma data | bloqueio: por conta, dia e valor, só podem ser vinculados tantos créditos quanto o **maior número visto num único arquivo**. Se houver mesmo dois pagamentos iguais, importar um extrato com o dia inteiro libera o segundo |
| Mesmo FITID e valor, datas a até 7 dias | bloqueio (data alterada ou FITID reutilizado) |
| Outro FITID (ou sem FITID), mesmo valor, datas a até 3 dias de um crédito já vinculado, e nenhum arquivo mostrou os dois juntos | **alerta** de possível duplicata |
| Mesmo arquivo em outra conta | importação recusada |
| Mesmo FITID, data e valor em outra conta já vinculada; ou, sem FITID, mesma data, valor e referência | bloqueio |
| Conta desativada | não importa nem vincula |

### Alertas que podem ser falsos

Com preço fixo, dois pagamentos legítimos se parecem: pagamentos de mesmo valor em dias próximos (até 3) que chegam em extratos separados (por exemplo, importação diária) pedem conferência. Importar o período em um só arquivo evita o alerta.

### Limites conhecidos

O CRM não tem como detectar, e a conferência humana continua necessária, quando:

- o Pix é de um paciente e a pessoa o confirma na cobrança de outro (desfazer o vínculo);
- o banco muda a data em mais de 3 dias e também o FITID (ou não o envia);
- o extrato de uma conta é importado em outra conta e, entre as duas exportações, mudam o FITID, a data ou (sem FITID) a referência.
