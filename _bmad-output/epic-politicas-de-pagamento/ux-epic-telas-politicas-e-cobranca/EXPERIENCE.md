---
status: final
updated: 2026-12-18
sources:
  - ../epic-politicas-de-pagamento.md
  - ../tickets/story-clinica-define-politicas-de-pagamento.md
  - ../tickets/story-equipe-emite-cobranca-mensal-e-semanal.md
  - ../../../src/design-system/tokens.css
---

# Telas: políticas de pagamento e cobrança

Protótipo: [mockups/telas.html](mockups/telas.html). Se o protótipo e este texto divergirem, vale o texto.
Aprovado pelo proprietário em 18/12/2026.

## Screens and IA

| Superfície | Onde fica | Para quê | Requisitos |
| --- | --- | --- | --- |
| Lista de políticas | Configurações → Agenda → Pagamento, no lugar de “Formas de pagamento” | Ver, criar, editar, desativar | REQ-01, 06, 24 |
| Editor de política (diálogo) | Lista de políticas | Nome, quando cobrar, dia, o que cobrar | REQ-02, 03, 04, 23 |
| Conferir conversão | Ativação do recurso | Contagem por política antes de ativar | REQ-08 |
| Ficha do paciente | Campo “Política de pagamento” | Uma política e, se mensal, o dia do paciente | REQ-05, 07, 19 |
| Alerta sem política | Financeiro → Cobranças | Listar e resolver pacientes sem política | REQ-09, 21 |
| Escolher sessões | Cobranças → Para emitir | Desmarcar sessões e emitir | REQ-12, 13, 14, 15, 22 |
| Refazer cobrança (diálogo) | Cobranças → Aguardando pagamento | Substituir o Pix aberto | REQ-16 |
| Cobranças substituídas | Cartão do paciente | Guardar o código e dar baixa nele | REQ-17 |
| Aviso de presença desfeita | Agenda | Confirmar a consequência | REQ-25, 26 |

“Saldos mensais” passa a se chamar “Cobranças”, porque agora há cobrança semanal.

Sem tela: REQ-18 (não repetir) e REQ-20 (registro do ciclo), ambos da história 2. O paciente não tem nenhuma tela de escolha (INV-1).

## Key Flows

**Ana, administradora, cria a política semanal.** Abre Pagamento, escolhe “Nova política” e “Toda semana”. Segunda-feira já vem marcada (REQ-23). Salva.

**Bia, do Financeiro, resolve quem ficou sem política.** Abre Cobranças e vê o alerta. Escolhe a política de cada paciente na própria lista. O paciente sai do alerta.

**Bia emite com o paciente pagando só parte.** Em “Para emitir”, todas as sessões vêm marcadas. Ela desmarca duas. O total e o botão mudam na hora. Ela gera o Pix, e as duas continuam em aberto (REQ-15).

**Bia refaz uma cobrança.** O cartão avisa que há sessões novas. Ela abre “Refazer cobrança”, compara o valor atual com o novo e confirma. O Pix anterior fica como “Substituído” (INV-5).

**O paciente paga o código antigo.** Bia abre “Cobranças substituídas”, confere o extrato e escolhe “Pagaram este código”. O sistema dá baixa só naquelas sessões e recalcula o saldo (REQ-17).

## State Patterns

| Estado | Comportamento |
| --- | --- |
| Carregando | O sistema mostra “Carregando…” no lugar da lista e não mostra total. |
| Sem pacientes a cobrar | “Nenhuma cobrança para emitir hoje.” |
| Nenhum paciente sem política | O sistema não mostra o alerta. |
| Nenhuma sessão marcada | O sistema desativa “Gerar Pix”. |
| Sessão marcada sem preço | O sistema não mostra total e desativa “Gerar Pix” (INV-4). |
| Sessão sem preço desmarcada | O sistema permite emitir as demais. |
| Saldo mudou durante a escolha | O sistema recusa a emissão, recarrega a lista e pede nova conferência. |
| Erro ao salvar ou emitir | O sistema mostra o erro no cartão e mantém a escolha. |
| Sem conexão | O sistema mantém a escolha e não emite. A equipe tenta de novo. |
| Sem permissão | Só Administrador vê os botões de editar política. Sem `billing:confirm`, a equipe não marca nem emite. |
| Política em uso | O sistema desativa “Desativar” e informa quantos pacientes usam a política (REQ-24). |
| Emissão automática desligada (padrão) | No dia da política, a cobrança entra em “Para emitir” e espera a equipe. |

## Component Patterns

- **Escolha de sessões:** todas vêm marcadas. A caixa “Todas as sessões” mostra estado parcial. O rodapé fica visível na rolagem.
- **Total:** o botão principal repete o valor. O sistema anuncia a mudança a leitores de tela.
- **Editor:** “Só aquela consulta” fica indisponível para semanal e mensal, porque não há consulta que dispare.
- **Dia 29 a 31:** em mês mais curto, o sistema usa o último dia.
- **Pix no banco:** “Pedir código ao banco” usa as mesmas sessões marcadas.
- **Refazer:** se nenhuma sessão do Pix atual entra no novo, os dois ficam em aberto (REQ-16).
- **Celular:** linhas e botões quebram em coluna. Nada rola na horizontal.

## Visual

Só tokens de `src/design-system/tokens.css` e componentes de `src/components/ui`. Nenhum token novo. Temas claro e escuro vêm dos mesmos nomes. Aviso usa `warning-subtle`, substituída usa `muted`, baixa usa `success-subtle`.

## Microcopy

| Usar | Evitar |
| --- | --- |
| “5 pacientes sem política de pagamento” | “Registros inconsistentes” |
| “Fica em aberto para a próxima cobrança” | “Excluída” |
| “Substituída” | “Cancelada” (para o Pix trocado) |
| “O código dele ainda funciona no banco” | “Pix inválido” |

## Decisions

Aprovadas pelo proprietário em 18/12/2026.

1. A emissão automática fica desligada no início. A cobrança entra em “Para emitir” e a equipe confere antes. Ligar a automação pede nova decisão sobre essa conferência.
2. A equipe pode desmarcar uma sessão sem preço e cobrar as outras. A sessão continua em aberto e vai para revisão.
3. Ao dar baixa num código antigo, o sistema refaz o Pix atual e avisa que é preciso reenviar.
4. “Saldos mensais” passa a se chamar “Cobranças”.
5. O assistente de WhatsApp informa os nomes das políticas ativas, no lugar das formas de pagamento.
