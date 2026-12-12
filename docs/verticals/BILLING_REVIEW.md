# Revisão financeira das consultas

Em **Revisão financeira**, usuários com a permissão `billing:view` podem consultar as consultas realizadas na agenda do CRM, com data, paciente, serviço, profissional e último valor registrado. Administrador, gerente e Financeiro podem consultar; o servidor verifica a sessão, o perfil ativo e a organização em cada requisição.

A lista não identifica automaticamente dívidas nem cria cobranças. A ausência de pagamento confirmado é apresentada como “pagamento não verificado”, não como valor em aberto. Um registro de pagamento anterior é sinalizado para conferência. Valores antigos continuam sob tratamento manual. Se o paciente ou serviço de uma consulta mudou após o registro do valor, a lista pede revisão e não mostra o valor antigo como aplicável ao novo registro.

O perfil Financeiro pode acessar somente esta tela e confirmar um agendamento que já esteja pendente, depois de comparar o recebimento com o extrato bancário. Administradores também podem confirmar; gerentes podem consultar, mas não confirmar. A confirmação grava o usuário e horário nos campos de pagamento do agendamento. Não é uma liquidação de saldo mensal: a fila ainda não agrupa consultas em uma cobrança nem realiza conciliação com o Bradesco.

Os resultados são paginados por data e identificador estáveis. A leitura é executada no servidor por função privada com filtros por organização; clientes autenticados e anônimos não podem chamar essa função diretamente. Erros de consulta não são apresentados como lista vazia. Esta etapa não inclui comprovantes, saldo mensal, emissão de Pix nem mensagens.

Os arquivos em `test/fixtures/billing-review/` validam a função em PostgreSQL **exclusivamente descartável**: executar primeiro `test/fixtures/appointment-price/setup.sql`, depois `test/fixtures/billing-review/setup.sql`, as migrations `20261224000000_platform_appointment_price_snapshots.sql` e `20261225000000_platform_billing_review.sql` e por fim `test/fixtures/billing-review/check.sql`, com `ON_ERROR_STOP` habilitado. A fixture é parcial e não equivale ao replay completo nem a uma jornada autenticada na interface.
