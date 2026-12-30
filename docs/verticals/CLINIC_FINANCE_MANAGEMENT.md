# Despesas, resultado e DMED

Implementado em 30/12/2026 (migration `20270208000000`). Menu Financeiro: **Despesas**, **Resultado** e **DMED**.

| Tela | Ver | Alterar |
|------|-----|---------|
| Despesas | `billing:view` | `billing:confirm` |
| Resultado | `billing:view` | — |
| DMED (tela e CSV) | `billing:confirm` | — |

Toda alteração de despesa e toda consulta ou exportação da DMED gravam `audit_logs` **antes** de agir (`finance.expense.*`, `finance.dmed.*`).

## Despesas

- Categoria, descrição, fornecedor (opcional), valor, vencimento e mês de competência (padrão: mês do vencimento).
- Despesa recorrente cria uma linha por mês, até 24; dia 31 vira o último dia do mês menor.
- A baixa é manual, com o dia do pagamento (nunca no futuro). O CRM não guarda os débitos do extrato.
- Despesa paga não pode ser excluída: desfaça o pagamento antes. "Esta e as próximas" remove só as não pagas.
- O repasse dos profissionais fica em Repasses; não lance como despesa.

## Resultado

**Resultado do mês (competência)** = receita das consultas cobráveis do mês − repasses do mês − despesas com competência no mês.

- Receita: o valor registrado para o paciente (particular ou coparticipação) mais o valor do convênio. Com a coparticipação ligada, os dois valores entram, como o sistema cobra hoje.
- O convênio só entra em consulta realizada ou falta cobrada (a mesma regra do malote). Cancelamento tardio cobrado conta só a parte do paciente.
- Glosa ou pagamento a menor do plano reduz a receita.
- Devolução não é descontada aqui; aparece no fluxo de caixa.
- A tela avisa quando há consulta sem preço ou repasse do mês ainda não fechado.

**Fluxo de caixa (ano)** usa o dia em que o dinheiro se moveu:

| Entrada/saída | Data |
|---------------|------|
| Particular: crédito do extrato ligado a uma cobrança (total ou parcial) | data do lançamento no banco |
| Convênio pago | data do pagamento informada |
| Despesa paga | data do pagamento |
| Repasse pago | data da baixa |
| Devolução | data da baixa da parcela |

Cobrança quitada com crédito do paciente não traz dinheiro novo. Crédito do extrato ainda não conferido aparece à parte e não entra no total.

## DMED (apoio à declaração)

Base: IN RFB nº 2.074/2022 (prestador pessoa jurídica informa CPF e nome de quem pagou e de quem foi atendido, com os valores recebidos de pessoas físicas no ano; prazo no último dia útil de fevereiro).

- Uma linha por paciente. O pagador é o responsável financeiro **atual** (não há histórico de responsável); sem responsável, é o próprio paciente.
- Pagamento por empresa aparece à parte e fica fora dos totais. Convênio não entra.
- Recebido = créditos do extrato no ano. Devoluções aparecem separadas, com o líquido: **quem decide o que declarar é o contador**.
- CPF ausente ou inválido aparece como pendência e vai no CSV. O CPF é corrigido na ficha do paciente (cadastro e responsável financeiro), que agora recusa CPF com dígito verificador errado.
- A data de nascimento (exigida quando o beneficiário não tem CPF) pode ser registrada na ficha do paciente, mas **ainda não sai no CSV da DMED**.
- A exclusão LGPD remove o CPF do paciente; exporte a DMED do ano antes, se for o caso.

O CSV **não é o arquivo da DMED**: os dados são digitados ou importados no programa da Receita.
