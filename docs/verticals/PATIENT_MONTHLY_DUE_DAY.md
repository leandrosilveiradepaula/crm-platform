# Preferência de dia mensal por paciente

Uma tabela privada guarda um dia inteiro de 1 a 31 ou ausência; sem preferência, a ficha mostra o dia 5 como padrão. Somente o serviço tem acesso à tabela, que tem RLS habilitada e chave estrangeira composta para o paciente e sua organização. A preferência pode ser consultada e alterada na ficha e em Conversas por quem tem `leads:edit`. As ações usam a organização da sessão e exigem que o paciente pertença a ela, mesmo quando não há preferência registrada. Erros de leitura não são tratados como ausência.

O campo é uma preferência usada pela tela **Saldos mensais** para calcular o vencimento quando o Financeiro prepara um Pix manual. Se o dia escolhido não existir no mês, o vencimento fica no último dia daquele mês. A preferência não cria nem envia cobranças automaticamente e não altera pagamentos, integrações ou agenda.

A migration está aplicada em produção. Enquanto não houver uma preferência individual, a tela usa o dia 5 como padrão; erros de leitura continuam sendo apresentados em vez de presumir esse padrão.
