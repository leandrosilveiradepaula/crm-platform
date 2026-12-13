# Preferência de dia mensal por paciente

Uma tabela privada guarda um dia inteiro de 1 a 31 ou ausência; sem preferência, a ficha mostra o dia 5 como padrão. Somente o serviço tem acesso à tabela, que tem RLS habilitada e chave estrangeira composta para o paciente e sua organização. A preferência pode ser consultada e alterada na ficha e em Conversas por quem tem `leads:edit`. As ações usam a organização da sessão e exigem que o paciente pertença a ela, mesmo quando não há preferência registrada. Erros de leitura não são tratados como ausência.

Este campo é apenas uma preferência. Ele não calcula datas, não cria ou envia cobranças e não altera pagamentos, integrações ou agenda. A regra para dias que não existem em meses curtos ainda precisa ser decidida antes de implementar cálculos de vencimento.

A migration deve ser revisada e aplicada em infraestrutura adequada antes de disponibilizar o campo. Enquanto ela não existir no banco, a ficha apresenta erro de leitura em vez de presumir o dia padrão.
