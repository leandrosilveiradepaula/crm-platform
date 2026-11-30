# Leads (Kanban e ficha) comparados com os prints da Clinia — 29/11/2026

Referência: prints da Clinia reenviados pelo proprietário em 29/11/2026 (fora do Git, como manda `REFERENCE_MANIFEST.md`). Comparação visual feita pelo agente sobre telas renderizadas num harness local com dados sintéticos, não sobre o CRM autenticado. Inspiração de padrões; nada de logo, textos, ícones próprios ou marca da Clinia.

| Padrão nos prints | Antes | Agora |
|---|---|---|
| Colunas do Kanban em fundo cinza claro, sem borda colorida; cabeçalho com marcador em anel, nome e contador em pílula | Cabeçalho em cartão separado, coluna inteira tingida com a cor da etapa | Coluna em `bg-muted`, marcador em anel com a cor da etapa, contador em pílula, descrição em uma linha |
| Botão "Criar" de largura total no topo de cada coluna | Não havia | "Novo lead" por coluna, que abre o cadastro já na etapa |
| Cartão compacto: título, pessoa, valor, ícones à direita, iniciais do responsável | Cartão com seletor de etapa e botão de editar sempre visíveis | Nome, serviço/unidade, origem e campanha, tempo desde a chegada, atalho de WhatsApp e iniciais do responsável; selo "Novo" no dia |
| Clique no cartão abre ficha larga sobre o quadro escurecido | Clique não fazia nada; edição em janela modal | Gaveta lateral larga (Enter também abre; Esc fecha) |
| Ficha: etapa em pílula no topo, "Ver conversa", "Marcar como perdido", "Marcar como ganho" | — | Etapa em pílula com seletor, "Ver conversa" (WhatsApp), "Marcar como (saída)", "Marcar como (ganho)", editar e fechar |
| Ficha: seções Contato e Origem e Detalhes com linhas ícone/rótulo/valor e UTM (Campanha, Fonte, Meio, Conteúdo) | — | Mesmo formato; UTM, unidade e interesse (colunas novas em `leads`) |
| Lateral da ficha com abas Histórico, Tarefas e Notas | — | Histórico só com eventos que o CRM guarda (criado, última atualização, motivo); Tarefas reais (`activities.lead_id`); Notas administrativas |

Diferenças mantidas de propósito: valor em R$ e temperatura não aparecem no cartão (a jornada da clínica não tem valor por lead ainda); histórico etapa por etapa não é inventado (o CRM ainda não grava mudanças de etapa); cores e tipografia continuam as do design system da plataforma.

Próximas telas dos prints, ainda não feitas: caixa de entrada em 3 colunas com filas e "Atribuir a mim", cartão "Criar agendamento" dentro da conversa (depende do Clínica Total), estatísticas com menu lateral de relatórios, configuração do agente de IA e editor de fluxos.
