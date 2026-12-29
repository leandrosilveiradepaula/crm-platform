# Avaliação do financeiro da clínica

Data: 29/12/2026. Código: `main` em `a5597d6`. A PR #144 foi mesclada durante a análise e só altera alertas.

Fontes: [retrato do código](research-clinic-money-flows.md) e [comparação com o mercado](../research-clinic-finance-systems/research-clinic-finance-systems.md). Nada foi executado em produção; os achados vêm da leitura do código.

Esforço: **P** = correção pontual, **M** = uma PR de funcionalidade, **G** = bloco com banco, telas e decisões suas.

## Resumo

O núcleo de cobrança é sólido: planos por paciente, Pix próprio, conferência por OFX com confirmação humana, crédito, estorno e auditoria. Os problemas estão em três pontos: rotinas automáticas que não rodam, falta de meios para corrigir erros e pouca visão de quem deve e há quanto tempo.

## 1. Defeitos (corrigir primeiro)

Atualização de 29/12/2026: os itens 1 a 4 foram corrigidos. O item 5 estava exagerado: o primeiro aviso de repasse que falha já gerava alerta e tem botão de reenvio, e continua sem reenvio automático. O que era silencioso (falha de rotina, envio travado, profissional sem telefone) passou a gerar alerta.

| # | Problema | Efeito | Esforço |
|---|---|---|---|
| 1 | As rotas `monthly-pix-issuance` e `professional-payouts` não estão nas rotas públicas | O agendador recebe 401: Pix automático, aviso por WhatsApp e fechamento de repasse não rodam | P |
| 2 | Os links "Ver recebimentos" e "Ver convênios" enviam sempre o dia 31 | Erro de período em meses com menos de 31 dias (próximo: fevereiro) | P |
| 3 | A fila de envio do Pix só é esvaziada quando há cobrança nova no dia | Avisos pendentes ficam parados | P |
| 4 | A nota fiscal do profissional vai para o repasse aguardando mais antigo, mesmo de valor zero | A nota pode cair no repasse errado | P |
| 5 | Falha ou travamento de rotina não gera alerta; o primeiro aviso de repasse que falha não é reenviado | Ninguém percebe | P/M |

Atenção no item 1: ao liberar as rotas, a emissão automática passa a agir se estiver ligada. Conferir as configurações antes.

Acrescentar um teste que exija que toda rotina do `vercel.json` esteja liberada. Os testes atuais não passam pelo middleware.

## 2. Lacunas de controle

| # | Lacuna | Proposta | Esforço |
|---|---|---|---|
| 6 | Não há como desfazer uma baixa errada | Estorno da baixa com motivo, permissão e auditoria | M |
| 7 | Não se registra a forma (dinheiro, cartão, transferência) nem a data real do recebimento | Campos na baixa; Pix conferido por OFX usa a data do extrato | M |
| 8 | Pagamento parcial só a partir do extrato | Permitir parcial lançado à mão | M |
| 9 | "Marcar como pago" na agenda não vai para a auditoria (quem e quando ficam no registro) | Auditar como as demais baixas | P |
| 10 | Recebimento de convênio não entra em Recebimentos nem no CSV; "Recebido dos planos" é por mês da sessão | Incluir no razão pela data do recebimento | M |
| 11 | Sessão sem preço no fechamento não entra no repasse e não é recalculada | Antes de fechar, listar e avisar as sessões sem preço (sem reabrir mês, como você decidiu) | P/M |
| 12 | Parte das funções de dinheiro no banco (baixa, saldo, crédito) só é testada manualmente | Levar os testes existentes para o CI | M |

## 3. Evoluções

| # | Evolução | Detalhe | Esforço |
|---|---|---|---|
| 13 | **Régua de cobrança** | Lembrete antes e depois do vencimento, com autorização do paciente e modelo aprovado do WhatsApp; alerta de vencido para a equipe. Hoje não há lembrete | M |
| 14 | **Painel de inadimplência** | Quem deve, quanto e há quantos dias; filtro por plano; exportação | M |
| 15 | **Extrato do paciente** | Consultas em aberto e pagas, para enviar por WhatsApp ou PDF; geração no dia do plano. É o pedido de 16/12 que ainda não existe como documento | M |
| 16 | **Demonstrativo do repasse** | Sessões, base e percentual para o profissional; hoje recebe só o total | M |
| 17 | **Convênios: lote e glosa** | Lote por operadora com protocolo, prazo previsto e recurso de glosa. O formato depende dos exemplos das operadoras | G |
| 18 | **Guias e encaminhamentos** | Quantidade de sessões autorizadas e validade; hoje o encaminhamento nunca vence | M |

## 4. Funções novas

| # | Função | Por quê | Esforço |
|---|---|---|---|
| 19 | Despesas e contas a pagar | Hoje só há repasses e estornos como saída | M |
| 20 | Fluxo de caixa e resultado mensal (DRE simples) | Depende de 7 e 19; aparece em vários concorrentes | M |
| 21 | Fechamento de caixa da Recepção | Só se houver dinheiro em espécie; depende de 7 | M |
| 22 | Fiscal: CPF do pagador validado e relatório para a DMED | Vale para clínica pessoa jurídica. O CPF já existe, mas é opcional | M |
| 23 | NFS-e (pessoa jurídica) ou Receita Saúde (profissional pessoa física) | Depende do regime; NFS-e pode exigir serviço externo com custo | G |
| 24 | Pacotes de sessões pré-pagos | Aparece em concorrentes; pode usar o crédito do paciente | M |

Prazo fiscal: a cobrança de CBS/IBS foi adiada para **01/03/2027**. Confirmar o impacto com o contador.

Fora da proposta, por decisões suas: API bancária, boleto ou cartão por gateway, reabertura de repasse fechado, segundo responsável financeiro e isenção de falta.

## 5. Ordem sugerida

1. **Bloco A:** itens 1 a 5 e 9.
2. **Bloco B:** 6, 7, 8 e 10 (baixa confiável).
3. **Bloco C:** 13, 14 e 15 (receber mais).
4. **Bloco D:** 19, 20 e 22 (gestão e fiscal).
5. **Bloco E:** 17 e 18, quando houver exemplos das operadoras.

## 6. Perguntas para você

1. A clínica é pessoa jurídica (Simples?) ou os profissionais faturam como pessoa física?
2. Há recebimento em dinheiro ou maquininha?
3. Você já tem exemplos de lote ou guia das operadoras? Alguma exige TISS em XML?

## Limites desta análise

- O item 1 foi confirmado no código, não nos registros da Vercel.
- A comparação de mercado é leve: páginas de venda, em geral sem data, sem teste dos produtos.
- Fora do defeito 1, há um ponto de baixa prioridade: as APIs de vendas do CRM original exigem só login e enviam dados à IA, mesmo com as telas ocultas na clínica.
