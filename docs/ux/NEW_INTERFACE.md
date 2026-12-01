# Nova interface — etapa 1 (menu, cor e tela Hoje)

Pedido do proprietário em 01/12/2026: a interface ainda parecia o CRM antigo. Proposta visual aprovada antes do código (cinco telas: Hoje, Conversas, Jornada, Agenda e celular). Este bloco entrega a etapa 1; Conversas, Jornada e Agenda no novo desenho são as etapas 2 e 3.

## O que mudou

- **Menu**: uma coluna com nomes, agrupada em seções, no lugar do trilho de ícones com submenu. Fundo escuro na cor da organização, nome da organização no topo (inicial quando não há logo). Recolhível no computador.
- **Modelos de menu por organização** (`src/config/workspace.ts`, `app_settings` chave `workspace`): `sales` (Comercial, todos os módulos de antes, em seções) e `care` (Atendimento: Hoje, Conversas, Jornada, Tarefas; Gestão: Indicadores, Configurações). Sem escolha salva, organizações com funil `psychology_clinic` usam `care`. Só muda o menu e a tela inicial: as rotas continuam com as mesmas permissões e acessíveis pelo endereço.
- **Cor**: paleta padrão verde (neutros com leve tom verde) em `tokens.css`, claro e escuro. Predefinições `petroleo`, `ameixa` e `azul` via `data-brand-color` no `<html>`, declaradas para os dois temas. Sem cor livre: só valores conferidos.
- **Configurações → Identidade → Menu e cor do sistema**: escolha do modelo e da cor, só administrador (`workspace.save`, auditada).
- **Tela Hoje** (`/hoje`, `src/config/today.ts`): quem espera a equipe (prazo da central, mais antigo primeiro, link abre a conversa em `/atendimento?conversa=<id>`), horários do dia no fuso da agenda (confirmação e lembrete), pessoas paradas há 3 dias ou mais por etapa aberta e origem dos contatos dos últimos 7 dias. Exige `leads:edit`. No modelo `care`, `/dashboard` redireciona para `/hoje`.
- **Celular**: barra fixa embaixo com três destinos do modelo e "Menu" (abre a gaveta). O botão de menu saiu do cabeçalho.

## Verificação

Testes, tipos e build no destino; aplicação real com Supabase local (migrations do repositório, dados fictícios), conta da clínica de exemplo e conta comercial, computador/tablet/celular, claro/escuro. axe (WCAG A/AA) sem violações nas telas novas; o aviso `heading-order` (boa prática, fora de WCAG) já existia nas páginas com h1 seguido de h3.

## Pendências

- Logo: o botão "Alterar Logo" de Identidade ainda não envia arquivo (herdado); o menu usa a inicial até existir envio de logo.
- O cabeçalho ainda mostra "Olá, nome" também na tela Hoje.

# Etapa 2 — Conversas e Jornada

## Jornada (`/leads` no modelo `care`)

- Etapas agrupadas em três fases: **Chegada**, **Cuidado** e **Depois** (`src/config/journey-board.ts`). A fase vem do campo opcional `phase` da etapa no preset do funil; sem ele, sai do tipo da etapa (aberta → Chegada, ganha → Cuidado, encerrada → Depois). Etapas de saída (`lost`) não viram coluna: ficam no painel "Não agendou · N", com o motivo.
- Cartão com o próximo passo da etapa (`nextStep` do preset), o próximo horário confirmado (agenda, até 60 dias) e aviso **Parada há N dias** quando uma etapa aberta passa de 3 dias sem mudança e sem horário marcado. O relógio parte da última mudança de etapa (`lead_events` tipo `stage`) ou da chegada.
- Filtros Todas / Minhas / Paradas, busca, origem, unidade e responsável. Os números do topo saíram desta tela (ficam em Indicadores). O botão "Novo lead" repetido em cada coluna saiu; há um "Novo contato" no topo.
- O modelo `sales` continua com a tela anterior (números, filtros, quadro/lista/cartões).

## Conversas (`/atendimento`, os dois modelos)

- A coluna de caixas e filas virou botões em cima da lista; fila em seleção quando existe.
- Cabeçalho da conversa com uma ação principal (Assumir ou Devolver ao assistente) e ícones para atribuir, pedir ajuda, encerrar e ver a ficha. Quando o assistente passou a conversa, a linha com o motivo aparece embaixo do nome.
- **Ficha fixa** à direita em telas largas (em telas menores, pelo ícone de ficha): responsável, próximo passo com botão Agendar (ou o horário marcado), etapas da jornada com a atual marcada, origem, unidade, interesse e link para a ficha completa. Dados lidos por `getInboxLeadProfile` (`leads:edit`, só da organização).

## Verificação da etapa 2

687 testes, tipos e build. Teste completo de navegador do CI rodado localmente em banco recém-criado (4 perfis, 474 checagens, axe com a versão do CI). Telas da clínica de exemplo conferidas em computador e celular.

# Etapa 3 — Agenda

- Tela própria em `/agenda` (no menu do modelo `care` e na barra do celular, que passa a ter Hoje, Conversas, Jornada, Agenda e Menu). Exige `leads:edit`.
- Uma semana por vez (segunda a domingo; `?semana=AAAA-MM-DD` aceita qualquer dia da semana), com navegação anterior / esta semana / próxima. Só aparecem os dias com atendimento, e um dia fechado aparece se tiver algo marcado.
- Por dia: horários marcados (pessoa com link para a ficha, serviço, profissional, "confirmou", "pelo assistente") e **horários livres** em blocos contínuos por profissional, tracejados, a partir de agora, só quando cabem o serviço mais curto do profissional (`src/config/agenda.ts`).
- Uma cor por profissional (paleta de gráficos do design system, claro e escuro); botões para esconder profissionais e chave para mostrar ou esconder os livres.
- Aviso de onde vem a agenda: com a agenda simulada, a tela diz que os horários ficam no CRM até a agenda oficial ser conectada. Sem agenda ligada, a tela leva a Configurações → Agenda. Nada é marcado nesta tela: o agendamento continua na conversa, com a pessoa.
- Os registros de agendamento passam a trazer `professional_id` (coluna já existente) para casar com o profissional; registros antigos casam pelo nome.
- O teste completo de navegador passa a visitar `/hoje` e `/agenda` com o perfil administrador.

## Logo da organização no menu

- Configurações → Identidade → Logo da Empresa envia o arquivo (PNG, JPEG ou WebP, até 256 KB). SVG é recusado porque pode carregar scripts. O servidor confere tipo e bytes (`isAcceptedLogoDataUrl` em `src/config/brand.ts`), exige `organization.save` com auditoria e grava em `app_settings.organization` (`logo_url` como data URL e `logo_tone`).
- O navegador mede a luminância dos pixels visíveis: logo claro com fundo transparente fica direto no menu escuro; logo escuro ou com fundo próprio ganha uma placa branca.
- Com logo, o menu mostra só a imagem (o nome fica para leitores de tela); no menu compacto volta a inicial.
- Salvar o formulário de identidade não troca o logo: ele muda só pelo envio ou pelo botão Remover.
- Nenhum logo de cliente fica no repositório; cada organização envia o seu.
- Verificação: testes em `test/organization-logo.test.ts`, RBAC em `test/server-admin-actions-rbac.test.ts`, build e prints locais do menu claro, escuro e no celular com um logo real enviado pela tela.

## Revisão final de cores e tamanhos

Hoje, Conversas, Jornada e Agenda conferidas em celular (390 px), tablet (768 px) e computador (1440 px), claro e escuro, com axe-core 4.14 (WCAG 2.2 AA): sem violações e sem rolagem lateral da página. Ajustes:

- Agenda: cor de cada profissional vem de uma paleta própria (`--person-1..5`) com o mesmo tom nos dois temas. Antes, no escuro, o segundo profissional ficava vermelho, a cor de alerta.
- Agenda no tablet: um dia sem horários não estica até a altura do dia vizinho.
- Jornada no celular e tablet: etapas vazias não deixam mais uma caixa alta em branco (`--ds-journey-column-min-height-compact`); no computador mantém a altura para arrastar.
- Ficam como estão, de propósito: a fase "Depois" da Jornada aparece rolando o quadro para o lado em telas de 1440 px, e os filtros de Conversas rolam para o lado no celular.
