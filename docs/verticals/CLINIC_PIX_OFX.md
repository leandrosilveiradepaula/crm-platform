# Conciliação Pix por extrato OFX

Disponível em **Financeiro → Conciliação Pix**, para Administrador e Financeiro (`billing:confirm`). Quem só tem `billing:view` vê o relatório, sem contas, extratos ou créditos.

Requer a migration `20270102000000_platform_pix_ofx_reconciliation.sql`. Sem ela, a tela avisa e a confirmação manual continua funcionando; a importação e as sugestões ficam indisponíveis.

## O que se faz

1. Cadastrar as contas bancárias da organização (banco e apelido). Contas podem ser desativadas, sem apagar histórico.
2. Importar um extrato OFX por vez, escolhendo a conta. O servidor exige extensão `.ofx` ou `.qfx`, até 2 MB, moeda BRL, um único extrato no arquivo e até 500 lançamentos.
3. Conferir as sugestões (TxID ou valor) e confirmar, uma a uma, no banco e depois no CRM. A confirmação liga o crédito à cobrança e dá a baixa na mesma transação.

4. Numa cobrança já confirmada manualmente, **vincular** o crédito que a pagou: o crédito é consumido e nenhuma baixa é repetida.

**A sugestão nunca confirma sozinha.** Não há conexão bancária, credencial de banco nem baixa automática. A confirmação manual pela tabela, sem OFX, segue igual.

A tela lista os créditos lançados de 31 dias antes a 31 dias depois do período de vencimento filtrado (até 900) e as 20 últimas importações.

## O que é guardado

Somente créditos. **O arquivo OFX não é armazenado** (não há bucket, caminho, download nem expurgo) e débitos não são gravados.

| Registro | Dados |
|---|---|
| Importação | conta, hash SHA-256 do arquivo, nome sanitizado, tamanho, período, contagens, usuário e data |
| Crédito | valor, data, tipo, referência do banco (NAME, MEMO, REFNUM, CHECKNUM, FITID), FITID, contagem usada contra repetição, cobrança vinculada, tipo do vínculo (confirmação pelo OFX ou baixa manual), alertas dispensados, usuário e hora |
| Aparição | em quais importações cada crédito foi visto |

A referência do banco pode conter o nome do pagador e outros dados pessoais. O vínculo crédito → cobrança não pode ser alterado nem apagado pela aplicação, só aponta para cobrança paga de mesmo valor, e o limite por dia nunca diminui.

## Um crédito nunca quita duas cobranças

As regras ficam no banco; importações, confirmações (inclusive a manual, sem OFX) e vínculos de uma organização são executados um de cada vez, então uma baixa manual é sempre vista pelos alertas de uma confirmação por OFX simultânea. Os dias das regras abaixo seguem o fuso da organização (`scheduling.timeZone`; America/Sao_Paulo quando ausente ou inválido), no banco e na tela. Há dois níveis: **bloqueio** (o crédito não pode ser vinculado) e **alerta** (pode, depois que a pessoa marca no diálogo que conferiu o banco; o alerta dispensado fica registrado).

**Identidade do crédito na conta:** data, valor e FITID. MEMO e NAME não entram, então reexportar o mesmo período com textos diferentes não cria outro crédito. Sem FITID, a identidade é data, valor e a ordem entre os lançamentos iguais do arquivo. O mesmo arquivo na mesma conta não grava nada de novo.

**FITID repetido no mesmo arquivo** com data, valor ou texto diferentes não identifica nada: esses lançamentos são lidos como se não tivessem FITID, a importação conta quantos foram e a tela avisa. Uma repetição idêntica é lida uma vez só.

| Situação | Tratamento |
|---|---|
| Crédito já vinculado | bloqueio |
| Crédito com data anterior à criação da cobrança | recusado na confirmação por OFX (e na sugestão dela) |
| Vínculo a baixa manual | aceito com crédito de até 7 dias antes da criação da cobrança até 3 dias depois da confirmação manual dela; fora disso, recusado |
| Banco gerou outro FITID, ou exportou sem FITID, na mesma data | bloqueio: por conta, dia e valor, só podem ser vinculados tantos créditos quanto o **maior número visto num único arquivo**. Se houver mesmo dois pagamentos iguais, importar um extrato com o dia inteiro libera o segundo |
| Mesmo FITID e valor, datas a até 7 dias | bloqueio para quitar cobrança em aberto (data alterada ou FITID reutilizado); o crédito ainda pode ser vinculado a uma baixa manual, depois que a pessoa marca que conferiu no banco (a dispensa fica registrada) |
| Outro FITID (ou sem FITID), mesmo valor, datas a até 3 dias de um crédito já vinculado, e nenhum arquivo mostrou os dois juntos | **alerta** de possível duplicata |
| Cobrança de mesmo valor confirmada manualmente, sem crédito, e crédito datado entre 7 dias antes da criação dela e 3 dias após a confirmação | **alerta** de possível baixa manual, até vincular o crédito certo |
| Mesmo arquivo em outra conta | importação recusada |
| Mesmo FITID, data e valor em outra conta já vinculada; ou, sem FITID, mesma data, valor e referência | bloqueio |
| Conta desativada | não importa nem vincula |

Um crédito bloqueado não impede a confirmação manual da cobrança. Não há botão de confirmação enquanto o mesmo pagamento aparecer duas vezes na lista (FITID regenerado ou extrato na conta errada): confirme pela tabela, vincule o crédito depois ou desative a conta errada.

### Alertas que podem ser falsos

Com preço fixo, dois pagamentos legítimos se parecem. Espere alerta quando:

- pagamentos de mesmo valor em dias próximos (até 3) chegam em extratos separados, por exemplo importação diária; importar o período em um só arquivo evita o alerta;
- há cobrança antiga confirmada manualmente cujo dinheiro não veio por esta conta (dinheiro, outra conta, extrato não importado): créditos do mesmo valor, de 7 dias antes da criação dela a 3 dias após a confirmação, continuam alertando até que um seja vinculado (ou, para os que ficaram fora dessa janela, deixam de alertar).

### Limites conhecidos

O CRM não tem como detectar, e a conferência humana continua necessária, quando:

- o Pix caiu **mais de 7 dias antes** de a cobrança ser registrada no CRM e ela foi confirmada manualmente: esse crédito não pode ser vinculado a ela e, sem alerta, ainda pode quitar outra cobrança aberta do mesmo valor criada antes dele;
- o crédito é usado numa cobrança e **depois** outra é confirmada manualmente com base no mesmo dinheiro (a confirmação manual não consulta o extrato; enquanto nenhuma cobrança paga estiver sem crédito, não há o que alertar);
- o recebimento foi registrado **sem cobrança Pix** (saldo ou consulta marcados como pagos): o crédito continua livre e sem alerta;
- a pessoa dispensa um alerta ou vincula o crédito errado a uma cobrança já confirmada (o vínculo não pode ser desfeito);
- o banco muda a data em mais de 3 dias e também o FITID (ou não o envia);
- o extrato de uma conta é importado em outra conta e, entre as duas exportações, mudam o FITID, a data ou (sem FITID) a referência.
