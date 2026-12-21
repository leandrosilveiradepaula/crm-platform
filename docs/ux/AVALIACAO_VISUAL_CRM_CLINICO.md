# Avaliação visual do CRM clínico

**Data:** 20/12/2026<br>
**Método:** avaliação UX do BMAD, inspeção visual de telas renderizadas<br>
**Destino observado:** `https://crm-platform-alpha.vercel.app`<br>
**Escopo:** CRM clínico. O CRM comercial ficou fora da avaliação.

## Resumo

A estrutura clínica já tem áreas reconhecíveis para Hoje, Conversas, Jornada, Agenda, Tarefas, Relatórios, Agente IA e Configurações. A sensação de desorganização vem principalmente de três pontos: termos de outra operação aparecendo na Jornada clínica, excesso de colunas/controles nas telas de trabalho e hierarquia insuficiente em configurações e estados do assistente.

Os achados mais fortes aparecem na Jornada e na Agenda em desktop. Em uma janela de aproximadamente 1920 × 1080, a Jornada distribui sete etapas em colunas estreitas; nomes de etapas e controles perdem espaço. A Agenda também apresenta uma fila de profissionais que ultrapassa a largura visível. Em viewport móvel de 419 × 872, a Jornada reorganiza os cartões verticalmente e continua utilizável, embora vários filtros ocupem quase toda a primeira tela. O tema escuro foi aberto e restaurado ao claro; não surgiu defeito visual evidente na tela da Jornada.

## Achados priorizados

### 1. Termos de origem comercial aparecem nos cartões clínicos — alto

**Tela:** Jornada (`/leads`).<br>
**Observação:** os cartões exibem repetidamente a origem “Kommo”, inclusive em etapas clínicas como Novo contato, Em atendimento e Avaliação agendada. Há também cartões com rótulos de contato que parecem importados de uma operação comercial.<br>
**Impacto:** confunde a recepção sobre a origem real do paciente e deixa a experiência clínica com aparência de CRM comercial parcialmente adaptado.<br>
**Recomendação:** revisar o mapeamento de origem usado pela clínica e os rótulos de dados importados; apresentar uma origem clínica compreensível ou indicar claramente que o valor ainda precisa de revisão.

**Correção implementada:** o marcador legado “Kommo” agora aparece como “Origem importada” na apresentação clínica da Jornada, ficha, filtros e relatórios. O valor gravado e a lógica de filtro não mudam. Outros valores permanecem sem conversão até haver confirmação de seu significado clínico.

### 2. Quadro da Jornada fica comprimido em desktop — alto

**Tela:** Jornada (`/leads`).<br>
**Observação:** sete etapas aparecem lado a lado. A etapa “Em acompanhamento” é truncada, e os cartões ficam estreitos; os resumos e chamadas de ação quebram em várias linhas. A rolagem vertical de muitas pessoas acontece dentro dessa distribuição já densa.<br>
**Impacto:** a equipe precisa decodificar títulos cortados e ler cartões comprimidos para comparar estados e localizar a próxima ação.<br>
**Recomendação:** reduzir etapas simultâneas por agrupamento ou navegação horizontal explícita; manter nomes completos e uma largura mínima para os cartões. Preservar os contadores e tornar visível qual grupo está sendo visto.

### 3. Agenda apresenta mais profissionais do que cabem na largura — alto

**Tela:** Agenda (`/agenda`).<br>
**Observação:** a visualização semanal mostra cartões de profissionais em uma faixa horizontal. Na captura desktop, a última coluna é cortada na borda e outros profissionais ficam fora da área visível. O aviso do Clínica Total e os filtros ocupam bastante altura antes do conteúdo.<br>
**Impacto:** pode parecer que a lista ou os horários terminam na pessoa visível; a equipe precisa descobrir a rolagem horizontal.<br>
**Recomendação:** dar pista persistente de conteúdo lateral (setas ou gradiente), manter a coluna ativa visível ao rolar e avaliar uma lista/grade com densidade configurável. Reorganizar os avisos para ocupar menos altura sem ocultar o estado do provedor.

### 4. Contagens da Agenda precisam de contexto consistente — alto

**Tela:** Agenda (`/agenda`).<br>
**Observação:** o cabeçalho mostra 502 horários marcados na semana, enquanto o filtro “Marcados” mostra 116 e os filtros de disponibilidade mostram zero. Esses números podem se referir a escopos distintos, mas a tela não explica a diferença à primeira vista. O período do cabeçalho vai de 14 a 20 de dezembro, enquanto os seletores de dia visíveis começam em segunda e vão até sexta.<br>
**Impacto:** a pessoa pode interpretar os totais como contraditórios ou não perceber que há dias/perfis fora do recorte visível.<br>
**Recomendação:** explicitar o período e o universo de cada total, alinhar o contador ao filtro ativo e mostrar claramente quando dias ou profissionais estão fora da faixa atualmente visível.

### 5. Estado de prontidão do Agente IA contradiz o status do canal — alto

**Tela:** Agente IA (`/assistente`).<br>
**Observação:** o topo mostra “Atendendo no WhatsApp” em verde ao mesmo tempo que indica 36% de prontidão e 4 de 11 itens configurados. A lista abaixo diz que faltam nome/tom, aviso de privacidade, descrições de serviços, endereços de unidades e documentos de referência.<br>
**Impacto:** transmite simultaneamente que o agente está atendendo e que faltam requisitos para atender bem; a equipe não sabe qual indicação deve prevalecer.<br>
**Recomendação:** separar “conexão do WhatsApp” de “prontidão para atender” e reservar estados verdes de sucesso para requisitos de prontidão satisfeitos. Explicar se o canal está conectado, em simulação, pausado ou realmente atendendo.

### 6. Configurações clínicas concentram muitos assuntos e alertas — médio/alto

**Tela:** Configurações → Agenda (`/settings?tab=scheduling`).<br>
**Observação:** a página combina navegação superior por assunto, navegação lateral por subtópico, um alerta de pendências com várias linhas, cartões de modo da agenda, conexão com o Clínica Total e um formulário longo. Uma barra fixa de salvamento permanece no rodapé.<br>
**Impacto:** exige orientação constante sobre onde a pessoa está e o que precisa fazer primeiro; o alerta ocupa quase a largura e altura de uma seção inteira.<br>
**Recomendação:** estruturar a área em páginas/subpáginas clínicas menores, apresentar pendências por prioridade e permitir dispensar ou recolher o resumo sem perder o acesso às ações. Manter o estado do salvamento junto ao grupo alterado e evitar competição com a navegação.

### 7. Painel Hoje mistura resumo vazio com uma lista muito longa — médio

**Tela:** Hoje (`/hoje`).<br>
**Observação:** os cartões “Precisam de você” e “Agenda de hoje” estão vazios, enquanto “Amanhã” exibe 90 horários em uma lista vertical longa. Na mesma página também aparecem Jornada, faltas, retorno, pacientes em risco, sumiços e mudança para online.<br>
**Impacto:** a área inicial fica extensa e desigual; o bloco longo de horários pode dominar o painel e empurrar sinais de trabalho prioritário para baixo.<br>
**Recomendação:** limitar a prévia a poucos horários com ação “Ver todos”, agrupar estados sem itens e ordenar os blocos pelo trabalho que a equipe precisa fazer hoje.

### 8. Minha agenda usa pouco a largura desktop — médio

**Tela:** Minha agenda (`/minha-agenda`).<br>
**Observação:** o conteúdo principal fica em uma coluna estreita e centralizada, com grandes áreas vazias em ambos os lados numa janela desktop larga. A legenda de estados aparece abaixo do dia, separada da lista de horários.<br>
**Impacto:** reduz a leitura rápida e faz uma tela operacional parecer um painel pequeno dentro do espaço disponível.<br>
**Recomendação:** ampliar a largura útil em desktop e aproximar a legenda da agenda; manter o limite de largura confortável em telas menores.

### 9. Filtros da Jornada consomem grande parte da primeira tela móvel — médio

**Tela:** Jornada, viewport de 419 × 872.<br>
**Observação:** busca, filtros de escopo, origem, responsável, etiqueta, modo Quadro/Lista e botão “Não agendou” ocupam várias linhas antes do primeiro cartão. As colunas se reorganizam em sequência vertical, o que mantém os cartões legíveis.<br>
**Impacto:** a equipe vê pouco da lista útil sem rolar e pode não associar os filtros aos cartões já exibidos.<br>
**Recomendação:** agrupar filtros secundários sob “Filtros”, deixar busca e filtros de uso frequente sempre visíveis e preservar um resumo das seleções ativas.

### 10. Conversas vazias deixam três painéis sem orientação suficiente — médio

**Tela:** Conversas (`/atendimento`).<br>
**Observação:** a interface mantém lista/filtros, painel central e ficha da pessoa vazios. A mensagem central explica que é preciso escolher uma conversa, mas não há conversas disponíveis na lista observada.<br>
**Impacto:** quando não há fila, boa parte da tela vira espaço sem ação, e o painel direito repete a dependência de uma seleção que ainda não existe.<br>
**Recomendação:** usar um estado vazio único e mais útil quando a fila estiver zerada, explicando se não há conversas ou se algum filtro restringiu a lista e oferecendo a ação adequada.

## Scorecard heurístico BMAD

Notas de 1 a 5, baseadas somente nas telas observadas; não substituem auditoria técnica de acessibilidade.

| Dimensão | Nota | Síntese |
|---|---:|---|
| Navegação e descoberta | 3 | Áreas principais estão acessíveis, mas Relatórios, Agente IA e Configurações usam navegações internas diferentes. |
| Hierarquia visual | 2 | Jornada, Agenda e Configurações competem com filtros, avisos e listas longas. |
| Texto e terminologia | 2 | “Kommo” na Jornada clínica e prontidão do Agente IA pouco coerente com o status de atendimento. |
| Organização e alinhamento | 2 | Colunas estreitas na Jornada, fila horizontal na Agenda e conteúdo estreito em Minha agenda. |
| Estados vazios e feedback | 3 | Há mensagens úteis, mas Conversas vazias e os estados do Agente IA podem orientar melhor. |
| Adaptação visual observada | 3 | Jornada e Minha agenda reorganizam no viewport móvel; filtros e faixa de dias ainda exigem rolagem. Tema escuro da Jornada parece consistente na inspeção rápida. |

## Cobertura e limites

- Inspecionados em desktop: Hoje, Conversas, Jornada, Agenda, Tarefas, Relatórios de pacientes, Agente IA e Minha agenda.
- Inspecionados em móvel: Jornada e Minha agenda, com viewport emulado de 419 × 872.
- Tema escuro conferido rapidamente na Jornada; tema claro foi restaurado ao final.
- Não foram abertas fichas individuais nem executadas ações de criar, alterar, mover, cancelar, enviar ou salvar.
- Nenhuma captura foi guardada neste documento; os achados descrevem a apresentação observada sem nomes ou outros dados de pacientes.
- Não houve avaliação de todos os estados, contas/perfis, larguras, formulários de edição ou critérios WCAG por ferramenta automática. As notas são heurísticas visuais, não certificação de acessibilidade.

## Ordem sugerida para correção

1. Resolver o vocabulário comercial exposto na Jornada clínica e verificar as origens importadas.
2. Corrigir o espaço horizontal da Jornada e da Agenda, incluindo pistas de rolagem e rótulos completos.
3. Tornar explícitos os estados distintos de conexão e prontidão do Agente IA.
4. Dividir e hierarquizar Configurações → Agenda.
5. Reduzir o peso visual das listas longas em Hoje e melhorar filtros/estados vazios em móvel.

## Bloco 2 — estados e contagens (20/12/2026)

A visão do agente separa a configuração do canal WhatsApp da prontidão derivada dos mesmos itens do checklist; uma falha ao consultar a configuração fica como indisponível. A Agenda identifica total da semana/mês e descreve o escopo dos chips (dia selecionado ou período visível, filtros profissionais/unidade/serviço; independente de “Mostrar”). Dados indisponíveis são apresentados como indisponíveis, não como zero. Cálculos, permissões e integrações não foram alterados. Verificação limitada a inspeção de código e `git diff --check`; não houve navegador autenticado descartável nem inspeção de captura renderizada.
