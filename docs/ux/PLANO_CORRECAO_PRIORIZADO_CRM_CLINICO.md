# Plano priorizado de correção do CRM clínico

Este plano organiza os problemas descritos em [Avaliação visual do CRM clínico](AVALIACAO_VISUAL_CRM_CLINICO.md). É um roteiro para implementação futura; **não altera a interface nem o comportamento do sistema**.

## Ordem recomendada

| Ordem | Bloco | Prioridade | Por que vem nesta ordem |
|---:|---|---|---|
| 1 | Confirmar termos e origem dos dados clínicos | P0 — antes de apresentação | Evita mascarar dados importados ou mostrar uma origem incorreta como se fosse verdadeira. |
| 2 | Esclarecer prontidão do Agente IA e contagens da Agenda | P1 — informação operacional | Remove sinais que hoje podem induzir a equipe a uma leitura errada do estado do atendimento. |
| 3 | Reorganizar Jornada e Agenda em desktop | P1 — fluxo diário | Trata as duas superfícies onde etapas, profissionais e conteúdo passam da largura útil. |
| 4 | Organizar Configurações clínicas e painel Hoje | P2 — reduzir sobrecarga | Reduz a quantidade de informação concorrente e o peso de listas extensas. |
| 5 | Refinar Conversas, Minha agenda e filtros móveis | P2 — consistência | Melhora estados vazios, aproveitamento do espaço e acesso aos filtros sem mexer nos fluxos existentes. |

## Bloco 1 — Termos e origem dos dados clínicos

**Achados relacionados:** origem “Kommo” e rótulos importados nos cartões da Jornada.

**Trabalho proposto:**

- Inventariar os valores de origem e os rótulos hoje apresentados no espaço clínico.
- Confirmar quais valores representam canais reais da clínica, quais são legado/importação e quais não têm interpretação confirmada.
- Definir nomes clínicos para valores confirmados. Para valores sem confirmação, apresentar “Origem não informada” ou um aviso explícito de revisão pendente, sem inventar uma origem.
- Conferir a apresentação em cartão, ficha, filtros e relatórios para manter o mesmo vocabulário.

**Critérios de aceite:**

- Nenhum termo de CRM comercial aparece como origem clínica sem significado confirmado pela clínica.
- Valores desconhecidos continuam distinguíveis e não são convertidos em canal fictício.
- Filtros e relatórios usam os mesmos rótulos dos cartões.
- A correção altera apresentação/mapeamento aprovado sem apagar ou reclassificar registros históricos em lote.

**Dependência:** confirmação de significado dos valores importados antes de alterar mapeamentos. Não iniciar limpeza de dados como parte de um ajuste visual.

## Bloco 2 — Estados do Agente IA e contagens da Agenda

### Agente IA

**Trabalho proposto:** separar visualmente conexão de canal, modo de operação e prontidão do assistente. A conexão com WhatsApp deve ter seu próprio estado; os requisitos incompletos devem permanecer como pendências de prontidão.

**Critérios de aceite:**

- “Conectado”, “em simulação”, “pausado” e “atendendo” são estados distintos, usados apenas quando confirmados pelo sistema.
- Percentual e lista de prontidão representam o mesmo estado.
- Estado incompleto não usa sozinho cor ou texto que comunique prontidão total.
- Cada pendência leva à área correspondente sem perder o contexto do resumo.

### Agenda

**Trabalho proposto:** conferir as definições de 502 horários, 116 marcados e disponibilidade; depois alinhar os nomes e o escopo dos contadores. Exibir período, filtros aplicados e dias incluídos junto aos totais.

**Critérios de aceite:**

- Cada contador explica o conjunto e período que representa.
- Os totais continuam compreensíveis quando se aplicam filtros de profissional, unidade, serviço ou tipo de vaga.
- Datas mostradas no cabeçalho e seletores cobrem o mesmo período, ou a tela explica o recorte.
- Nenhuma contagem é alterada apenas para parecer coerente: diferenças devem ser explicadas pela definição ou corrigidas na origem funcional apropriada.

## Bloco 3 — Jornada e Agenda em desktop

### Jornada

**Trabalho proposto:** reduzir a quantidade de etapas simultâneas ou oferecer navegação horizontal explícita com largura mínima para cartões e títulos completos. Preservar contadores, filtros e ações existentes.

**Critérios de aceite:**

- Nomes de etapas não terminam truncados na largura de referência desktop.
- Cartões mantêm leitura de nome, tempo parado e próxima ação sem quebras excessivas.
- Se houver rolagem horizontal, ela tem pista visual persistente e mantém visível a etapa selecionada.
- Os contadores por etapa e o total do funil continuam reconciliados.

### Agenda

**Trabalho proposto:** dar pistas claras de conteúdo horizontal, manter o profissional selecionado visível ao navegar e reduzir a altura ocupada por avisos/filtros sem esconder a origem da agenda ou limitações do Clínica Total.

**Critérios de aceite:**

- Em 1440 px e 1920 px, é evidente que existem profissionais fora da faixa visível quando houver overflow.
- Nenhuma coluna parcialmente cortada parece ser o fim da lista.
- A seleção atual de profissional e dia permanece clara durante a navegação.
- Estados de agenda CRM, Clínica Total e agenda simulada continuam distinguíveis.

## Bloco 4 — Configurações clínicas e painel Hoje

### Configurações

**Trabalho proposto:** manter a hierarquia principal por área e agrupar itens de Agenda em unidades menores: provedor, serviços, profissionais, unidades, disponibilidade, lembretes/avisos e pagamento. Resumir pendências em uma lista priorizada e contextual.

**Critérios de aceite:**

- A pessoa identifica área e subtópico ativos sem depender de memória da navegação.
- O resumo de pendências não empurra o formulário principal para baixo sem oferecer acesso direto aos itens.
- Ações de salvar, estados de erro e dados que vêm do Clínica Total preservam posição e significado atuais.
- Nenhum grupo novo altera regra de cobrança, permissões ou integração.

### Hoje

**Trabalho proposto:** limitar a prévia de horários de amanhã, oferecer “Ver agenda” e ordenar os demais blocos pela ação esperada. Estados vazios podem ser compactos, mas devem continuar distinguíveis de falhas de carregamento.

**Critérios de aceite:**

- A prévia não ocupa a maior parte da primeira tela quando há muitos horários.
- “Sem itens” e “não carregou” têm mensagens diferentes.
- Sinais que pedem resposta da equipe ficam visíveis antes das listas informativas longas.

## Bloco 5 — Conversas, Minha agenda e filtros móveis

**Trabalho proposto:**

- Conversas: consolidar o estado vazio quando a fila não contém itens e diferenciar fila realmente vazia de busca/filtros sem resultado.
- Minha agenda: usar melhor a largura em desktop e manter a legenda próxima dos horários.
- Jornada móvel: recolher filtros menos usados em um painel “Filtros”, manter busca e seleções ativas visíveis.
- Faixa de dias móvel: tornar a navegação lateral e os dias fora da vista mais fáceis de perceber.

**Critérios de aceite:**

- A interface distingue vazio real, nenhum resultado filtrado e erro de carregamento.
- Em 390 px, a ação principal e o contexto da tela continuam visíveis sem sobreposição.
- Filtros ativos permanecem identificáveis quando o painel está recolhido.
- Não há rolagem horizontal acidental do documento; faixas intencionalmente roláveis indicam que continuam.

## Validação recomendada para cada bloco

- Conferir a implementação no navegador autenticado em desktop (1440 e 1920 px) e móvel (390 px), com tema claro e escuro.
- Rever os perfis clínicos relevantes, especialmente administrador/gestor, recepção e profissional, para confirmar navegação, rótulos e estados permitidos.
- Usar somente fixture descartável e dados sintéticos quando uma jornada precisar de interação ou registros preenchidos.
- Fazer revisão visual das capturas sanitizadas da mesma revisão de código; não usar listas de rotas, CI ou catálogo estático como substituto da inspeção visual.
- Verificar teclado, foco, nomes acessíveis, contraste e zoom/reflow; tratar resultado inconclusivo como pendência de verificação, não como aprovação.
- Revalidar contagens e regras da Agenda sem modificar cálculos de cobrança ou presença como parte de um ajuste visual.

## Fora deste plano

- CRM comercial e sua navegação.
- Alterações em produção, integrações reais, envio de mensagens ou movimentos de pacientes.
- Mudanças de RBAC, migrations, regras financeiras ou reclassificação massiva de dados.
- Redesign de todas as telas secundárias sem evidência adicional; elas podem ser priorizadas depois de uma rodada visual específica.

