# Plano priorizado de correção do CRM clínico

Este plano organiza os problemas descritos em [Avaliação visual do CRM clínico](AVALIACAO_VISUAL_CRM_CLINICO.md). O Bloco 1 foi implementado como ajuste de apresentação; os demais blocos seguem como roteiro.

## Situação do Bloco 1 — implementado

- O marcador legado `Kommo` é exibido como **Origem importada** somente no espaço clínico: cartões, lista, ficha, resumo, filtros e relatórios.
- Os filtros continuam comparando o valor original armazenado; nenhum registro foi atualizado ou reclassificado.
- Outros valores de origem mantêm o texto recebido. Não havia confirmação para convertê-los em canais clínicos.
- Os textos visíveis da Jornada clínica que chamavam pessoas de “leads” foram ajustados para “pessoas”; o espaço comercial mantém seu vocabulário.
- A inspeção e os dados disponíveis não confirmam quais canais representam origens reais da clínica. Essa confirmação continua necessária antes de qualquer mapeamento adicional.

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

**Trabalho realizado:**

- O valor observado `Kommo` corresponde a um marcador legado de importação já identificado no código.
- O marcador é apresentado como “Origem importada” em cartão, ficha, filtros e relatórios clínicos, sem modificar a chave do filtro.
- Valores sem confirmação mantêm sua distinção e texto original. Não foram convertidos em canal fictício.
- A confirmação dos canais reais da clínica depende de informação da clínica; não foi presumida a partir de dados ou da marca importadora.

**Critérios de aceite:**

- Nenhum termo de CRM comercial aparece como origem clínica sem significado confirmado pela clínica.
- Valores desconhecidos continuam distinguíveis e não são convertidos em canal fictício.
- Filtros e relatórios usam os mesmos rótulos dos cartões.
- A correção altera apresentação/mapeamento aprovado sem apagar ou reclassificar registros históricos em lote.

**Dependência para mapeamentos futuros:** confirmação de significado dos valores importados antes de adicionar novos rótulos. Não iniciar limpeza de dados como parte de um ajuste visual.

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

### Estado em 21/12/2026

- Configurações clínicas já organiza a Agenda por subtópicos e mostra lacunas contextuais com atalhos para a área correspondente; foi preservado no ajuste.
- O Hoje limita a prévia de amanhã a cinco horários, conserva o total e aponta a Agenda completa quando há mais itens.
- Verificação local do ajuste: `git diff --check` e `test/clinic-agenda-followups.test.ts` passaram. A revisão visual na Preview ficou bloqueada: o ambiente Vercel Preview tem as mesmas variáveis Supabase de Production; falta Preview descartável com dados sintéticos.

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

### Continuação integrada

- A Agenda inclui no seletor e na semana dias fechados localmente que possuem vagas devolvidas pela agenda externa, sem criar horários novos.
- Em Minha agenda, a legenda fica próxima da lista e pode ser aberta quando necessário; os cartões mostram serviço, modalidade e unidade antes de expandir. No celular, o dia selecionado é mantido visível.
- Conversas oferece nova tentativa quando a atualização falha e limpeza direta quando a busca ou filtros não encontram itens.
- Na Jornada móvel, filtros rápidos ocupam uma faixa rolável e as seleções secundárias continuam identificadas.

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

## Bloco 2 — implementação em 20/12/2026

- A visão geral do Agente IA apresenta a configuração do WhatsApp separada da prontidão calculada pelo checklist. Uma falha de leitura aparece como estado indisponível. Não afirma atendimento ativo nem pausa geral.
- Os chips da Agenda descrevem período e filtros de profissional, unidade e serviço; deixam explícito que não dependem de “Mostrar”. O total de cabeçalho é identificado como semanal/mensal e continua com sua definição anterior.
- Falha de leitura da agenda mostra totais e chips como indisponíveis; não converte ausência de dados em zero. Os cálculos e integrações existentes foram preservados.
- Verificação desta implementação: inspeção de fontes e `git diff --check`. Sem sessão autenticada descartável, não houve verificação visual renderizada nem jornada de navegador.
