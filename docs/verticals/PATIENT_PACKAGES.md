# Pacotes de sessões pré-pagos

Item 24 da avaliação financeira. Migration `20270218000000_platform_patient_packages.sql`.

## O que é

Um pacote é um **valor em reais, com nome**, pago antes das consultas ("Pacote de 10 sessões", R$ 900,00). Depois que o Financeiro confere o pagamento no extrato, o valor vira **crédito do paciente**: o mesmo crédito que já nasce de cancelamento pago, e que já abate as próximas cobranças Pix e quita saldos (reserva no Pix, baixa total, extrato do paciente).

- O pacote **não conta sessões** e **não tem desconto**. Não há controle de quantas sessões restam nem validade. O repasse, o resultado do mês e o valor de cada consulta seguem o valor registrado em cada consulta.
- Decisão do proprietário (31/12/2026): crédito em reais, Pix gerado pelo CRM e conferido pelo extrato.

## Fluxo

| Passo | Quem | Onde |
|-------|------|------|
| Vender: nome e valor | `billing:confirm` (admin e financeiro) | Ficha do paciente → aba financeira → **Pacotes de sessões** |
| Pix do pacote (QR e copia e cola, TxID próprio) | gerado pelo CRM com a chave cadastrada nas configurações de pagamento | mesma aba |
| Conferir: crédito do extrato de mesmo valor | `billing:confirm` | **Financeiro → Pacotes** |
| Cancelar enquanto aguarda pagamento | `billing:confirm` | **Financeiro → Pacotes** |
| Ver | `billing:view` | as duas telas |

- O envio do Pix ao paciente é feito pela equipe (copiar ou enviar o QR). O CRM não envia a venda pelo WhatsApp.
- Sem chave Pix, nome e cidade da clínica nas configurações de pagamento, não há como vender (a tela avisa).
- Cada paciente pode ter até 5 pacotes aguardando pagamento.
- Toda venda, conferência e cancelamento grava a auditoria financeira **antes** (`package.sell`, `package.confirm`, `package.cancel`).

## Como o pagamento é conferido

O pagamento só vale com um **crédito do extrato OFX** (o comprovante do paciente não basta). A tela Pacotes mostra, para cada venda, os créditos importados que:

- têm o **mesmo valor** do pacote;
- chegaram **no dia da venda ou depois**;
- **não foram usados** em outra cobrança, parcial ou pacote.

O banco aplica as mesmas travas do OFX das cobranças (mesmo identificador, outra conta, limite por dia e valor) e os mesmos avisos que a pessoa precisa marcar como conferidos. Um crédito usado em pacote **não paga** cobrança nem outro pacote, e o pacote **não é pago duas vezes**.

Na tela **Conciliação Pix**, o crédito aparece como "Pagamento de pacote de sessões" e não oferece desfazer vínculo (não há desfazer: cancele a venda antes de pagar, ou trate a devolução na Revisão financeira).

## Efeitos no restante do financeiro

- **Fluxo de caixa e DMED:** o valor entra como recebido de pessoa física, na data do lançamento do banco, pelo paciente que comprou. Sai do grupo "créditos sem conferência".
- **Resultado do mês (competência):** a venda não é receita. A receita continua sendo cada consulta realizada; quitar uma consulta com o crédito do pacote não traz dinheiro novo.
- **Exportação LGPD do paciente:** inclui as vendas (nome do pacote, valor, situação e datas; sem o Pix).
- **Exclusão LGPD:** o registro financeiro permanece e o paciente é anonimizado, como as demais cobranças.
- **Lembretes e "pode já ter pago":** um crédito usado em pacote não faz o CRM suspender cobrança de outra pessoa.

## O que o banco garante

- `patient_package_sales` é privada (RLS ligado), legível só pelo servidor; criar, conferir e cancelar passam por funções que repetem a verificação de perfil (admin ou financeiro).
- Um crédito do paciente vem de **uma** origem: consulta cancelada paga ou venda de pacote (CHECK).
- Venda e crédito do paciente nascem na **mesma transação**, com os mesmos bloqueios usados pelo Pix e pelo uso do crédito.
- Cancelada, a venda não recebe pagamento depois. Se o paciente pagar assim mesmo, o crédito fica sem uso no extrato (devolver ou lançar de novo).

## Fora do escopo (decidir quando houver necessidade)

- Catálogo de pacotes com preço fixo (hoje o nome e o valor são digitados).
- Contagem de sessões, validade e desconto por sessão.
- Devolução do saldo não usado do pacote (hoje trata o Financeiro, fora do CRM).
- Envio do Pix do pacote pelo WhatsApp e lembrete de pacote não pago.
