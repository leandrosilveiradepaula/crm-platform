# Conciliação Pix por extrato OFX

Disponível em **Financeiro → Conciliação Pix**, para Administrador e Financeiro (`billing:confirm`). Quem só tem `billing:view` vê o relatório, sem contas, extratos ou créditos.

Requer a migration `20270102000000_platform_pix_ofx_reconciliation.sql`. Sem ela, a tela avisa e a confirmação manual continua funcionando; a importação e as sugestões ficam indisponíveis.

## O que se faz

1. Cadastrar as contas bancárias da organização (banco e apelido). Contas podem ser desativadas, sem apagar histórico.
2. Importar um extrato OFX por vez, escolhendo a conta. O servidor exige extensão `.ofx` ou `.qfx`, até 2 MB, moeda BRL, um único extrato no arquivo e até 500 lançamentos.
3. Conferir as sugestões (TxID ou valor) e confirmar, uma a uma, no banco e depois no CRM. A confirmação liga o crédito à cobrança e dá a baixa na mesma transação.

**A sugestão nunca confirma sozinha.** Não há conexão bancária, credencial de banco nem baixa automática. A confirmação manual pela tabela, sem OFX, segue igual.

A tela lista os créditos lançados de 31 dias antes a 31 dias depois do período de vencimento filtrado (até 900) e as 20 últimas importações.

## O que é guardado

Somente créditos. **O arquivo OFX não é armazenado** (não há bucket, caminho, download nem expurgo) e débitos não são gravados.

| Registro | Dados |
|---|---|
| Importação | conta, hash SHA-256 do arquivo, nome sanitizado, tamanho, período, contagens, usuário e data |
| Crédito | valor, data, tipo, referência do banco (NAME, MEMO, REFNUM, CHECKNUM, FITID), FITID, contagem usada contra repetição, cobrança vinculada, usuário e hora |

A referência do banco pode conter o nome do pagador e outros dados pessoais. O vínculo crédito → cobrança não pode ser alterado nem apagado pela aplicação.

## Um crédito nunca quita duas cobranças

As regras ficam no banco (função `pix_ofx_credit_block_reason`); importações e confirmações de uma organização são executadas uma de cada vez. Na dúvida, o CRM bloqueia o vínculo e uma pessoa decide, conferindo o banco.

**Identidade do crédito na conta:** data, valor e FITID. MEMO e NAME não entram, então reexportar o mesmo período com textos diferentes não cria outro crédito. Sem FITID, a identidade é data, valor e a ordem entre os lançamentos iguais do arquivo. O mesmo arquivo na mesma conta não grava nada de novo.

| Situação | Tratamento |
|---|---|
| Crédito já vinculado | bloqueado |
| Banco gerou outro FITID, ou exportou sem FITID | por conta, dia e valor, só podem ser vinculados tantos créditos quanto o **maior número visto num único arquivo**. Se houver mesmo dois pagamentos iguais, importar um extrato com o dia inteiro libera o segundo |
| Mesmo FITID e valor, datas a até 7 dias | bloqueado (data de lançamento alterada ou FITID reutilizado) |
| Mesmo FITID repetido dentro de um arquivo | só a primeira ocorrência é lida |
| Mesmo arquivo em outra conta | importação recusada |
| Mesmo FITID, data e valor em outra conta já vinculada; ou, sem FITID, mesma data, valor e referência | bloqueado |
| Conta desativada | não importa nem vincula |

Um crédito bloqueado não impede a confirmação manual da cobrança, que não cria vínculo com o extrato. Também não há botão enquanto o mesmo pagamento aparecer duas vezes na lista (FITID regenerado ou extrato na conta errada): confirme pela tabela ou desative a conta errada.

### Limites conhecidos

O CRM não tem como detectar, e a conferência humana continua necessária, quando:

- a cobrança foi confirmada **manualmente** (sem OFX) e o mesmo crédito é depois vinculado a outra cobrança de mesmo valor;
- o extrato de uma conta é importado em outra conta e, entre as duas exportações, mudam o FITID, a data ou (sem FITID) a referência;
- o banco exporta o mesmo crédito sem FITID em datas diferentes, ou muda a data em mais de 7 dias.
