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

- Etapa 2: Conversas e Jornada no novo desenho (ficha fixa, fases, saídas à parte). Etapa 3: Agenda como tela própria.
- Logo: o botão "Alterar Logo" de Identidade ainda não envia arquivo (herdado); o menu usa a inicial até existir envio de logo.
- O cabeçalho ainda mostra "Olá, nome" também na tela Hoje.
