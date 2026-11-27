# Modelos de documentos de distribuidores

O fluxo "Baixar formulário do distribuidor" (Pipeline → oportunidade ganha) preenche uma planilha de pedido de hardware do distribuidor com ExcelJS (`src/services/DistributorOrderService.ts`, aba `Pedido HW`).

O modelo **não é distribuído com a plataforma**: o arquivo da origem continha dados cadastrais de terceiros e da empresa de origem. Cada instalação fornece o próprio modelo:

- coloque o arquivo em `docs/templates/distributor-order-hw.xlsx` (não versionar se contiver dados reais), ou
- defina `DISTRIBUTOR_ORDER_TEMPLATE_PATH` com o caminho do arquivo no servidor.

Sem modelo, a ação retorna a mensagem de erro já existente ("Não foi possível processar o pedido do distribuidor.") e nenhuma outra funcionalidade é afetada.
