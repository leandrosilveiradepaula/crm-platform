# Valor registrado por consulta

Na agenda própria, depois que uma consulta é marcada como realizada, a equipe pode abrir **Valor da consulta**, escolher particular ou um plano com valor por sessão cadastrado e confirmar o valor exibido. O histórico guarda serviço, paciente, modalidade, valor em centavos, responsável e data; mudanças posteriores no cadastro de preços não reescrevem registros anteriores. O cadastro deve ser conferido com a data da consulta: o sistema não deduz preços históricos a partir do valor atual.

O registro é uma referência para a futura cobrança, não comprova pagamento e não cria débito ou Pix. Os valores antigos continuam sendo tratados manualmente. A futura cobrança deverá usar somente consultas elegíveis após o marco de início definido pela clínica, conferir o estado de pagamento e respeitar os bloqueios do cálculo mensal. Valores mensais, cobertura desconhecida ou preço ausente não são oferecidos como valor por sessão.

As ações exigem `leads:edit` e usam a organização da sessão. A tabela é privada e tem RLS; o registro é feito por uma função acessível ao serviço, que verifica a consulta, o paciente, o serviço, a versão anterior e a configuração de preços sob bloqueio transacional. Uma tela desatualizada precisa ser recarregada. A exportação de dados do paciente inclui o histórico e sua exclusão remove os registros associados.

Os arquivos em `test/fixtures/appointment-price/` permitem verificar a migration com PostgreSQL **exclusivamente descartável**: aplique `setup.sql`, a migration `20261224000000_platform_appointment_price_snapshots.sql` e `check.sql` nessa ordem, com `ON_ERROR_STOP` habilitado. A fixture cria tabelas e papéis mínimos e não comprova replay completo das migrations nem jornada autenticada da aplicação.
