---
title: 'CRM clínico: navegação desktop da Jornada e Agenda'
type: refactor
ticket: ''
created: '2026-12-21'
status: built
baseline_revision: '3a4212b3a30ff44cc723846e50586ff7b51935e1'
route: full
route_source: auto
risk: medium
review: quick
review_source: pinned
lenses_ran: [quick]
review_loop_iteration: 0
context:
  - docs/ux/PLANO_CORRECAO_PRIORIZADO_CRM_CLINICO.md
  - docs/verticals/PSYCHOLOGY_CLINIC.md
  - src/design-system/tokens.css
---

<frozen-after-approval reason="human-owned intent - do not modify unless human renegotiates">

## Intent

**Problem:** Na Jornada clínica, títulos de etapas podem ser truncados e o quadro não dá pista persistente de continuação lateral. Na Agenda diária, colunas de profissionais podem terminar cortadas sem deixar claro que há mais conteúdo, e a pessoa selecionada perde destaque durante a navegação.

**Approach:** Melhorar a leitura de cabeçalhos e sinalizar o conteúdo horizontal nas duas telas. Na Agenda, manter o dia e profissional selecionados evidentes junto à faixa rolável e compactar a área de filtros/avisos em desktop, preservando as mensagens de origem e disponibilidade.

**Success signal:** Em larguras desktop de 1440 e 1920 px, quando houver conteúdo lateral, a continuidade é perceptível; títulos e seleção ativa são legíveis, e os dados e ações existentes permanecem coerentes.

## Boundaries & Constraints

**Always:** Manter o CRM clínico e o layout care; preservar etapas do funil, contadores, cartões, drag and drop, filtros, seleção de dia/profissional, ações de agenda e estados de CRM, Clínica Total, simulação e indisponibilidade. Manter acessibilidade de teclado, foco e nomes acessíveis.

**Never:** Alterar CRM comercial, dados ou cálculos de agenda, regras de cobrança/presença, permissões, integração com Clínica Total, schema ou comportamento de negócio. Não remover avisos sobre origem/limitações nem criar estado de integração fictício.

## I/O & Edge-Case Matrix

| ID | Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----|----------|--------------|---------------------------|----------------|
| UX-01 | Jornada com títulos longos e várias etapas | Funil clínico renderizado em desktop | Títulos de etapas ficam legíveis; se houver rolagem, a faixa comunica continuidade sem alterar estágios ou totais | Layout continua operável por teclado e preserva foco |
| UX-02 | Agenda diária com mais profissionais que cabem | Dia selecionado e colunas horizontais | Profissional/dia ativos permanecem identificáveis e a existência de outras colunas fica clara | Estado sem colunas mantém o vazio atual |
| UX-03 | Agenda com diferentes origens ou falha | CRM, Clínica Total, simulação ou falha de leitura | Origem, limitações e indisponibilidade continuam distintas após compactação | Mensagens existentes permanecem disponíveis e compreensíveis |

</frozen-after-approval>

## Code Map

- `src/components/leads/JourneyBoard.tsx` -- quadro em fases horizontais e cabeçalhos das etapas; preservar `JourneyCard`, agrupamento, totais e drag and drop.
- `src/config/journey-board.ts` -- fases e agrupamento do funil; conteúdo é fonte dos rótulos, não alterar regras nem ordenação.
- `src/components/agenda/AgendaView.tsx` -- seleção do dia e faixa horizontal de profissionais; preservar origem, ações e colunas calculadas.
- `src/components/agenda/AgendaFilters.tsx` -- barra de filtros e notas de disponibilidade/origem; compactar apenas espaçamento visual, sem remover contexto.
- `src/design-system/tokens.css` -- largura semântica das colunas da Jornada, se a solução pedir ajuste do token já usado.
- `docs/ux/PLANO_CORRECAO_PRIORIZADO_CRM_CLINICO.md` -- requisitos e limites do Bloco 3.

## Tasks & Acceptance

**Execution:**
- [x] `src/components/leads/JourneyBoard.tsx` -- tornar rótulos das etapas legíveis e comunicar de forma perceptível a rolagem lateral quando necessária -- reduz perda de contexto sem mudar contagens ou cartões.
- [x] `src/components/agenda/AgendaView.tsx` -- sinalizar continuidade da faixa de profissionais e manter dia/profissional atual reconhecíveis junto à faixa -- evita que corte de coluna pareça fim da lista.
- [x] `src/components/agenda/AgendaFilters.tsx` -- reduzir espaço vertical de filtros e avisos em desktop preservando textos de origem e limitação -- melhora área útil da Agenda.
- [x] `src/design-system/tokens.css` -- ajustar o token de largura da Jornada somente se necessário para cumprir legibilidade sem afetar o Kanban comercial.

**Acceptance Criteria:**
- UX-01: WHEN o quadro da Jornada tiver mais conteúdo horizontal que a área visível, THE SYSTEM SHALL indicar visualmente que há continuação e exibir integralmente os títulos das etapas na largura de coluna disponível.
- UX-02: WHEN a Agenda diária tiver colunas além da área visível, THE SYSTEM SHALL deixar clara a continuação lateral e manter dia e filtro de profissional ativos identificáveis fora da faixa rolável.
- UX-03: WHEN a barra da Agenda for exibida em desktop, THE SYSTEM SHALL ocupar menos altura sem ocultar a origem, limites, estado simulado ou indisponibilidade.
- UX-04: WHEN telas clínica Jornada e Agenda renderizarem após as mudanças, THE SYSTEM SHALL preservar contadores, filtros, ações e regras de dados existentes.

## Implementation Notes

The Journey and Agenda day regions measure right-side overflow and show an edge fade only when additional content remains. Stage labels wrap; the Agenda filters use tighter desktop spacing. No data, count, action, or integration logic was changed.

## Verification

**Commands:**
- `git diff --check` -- expected: no whitespace errors.

**Manual checks (if no CLI):**
- Inspecionar alterações nos componentes e confirmar que rótulos/cues não mudam os dados, contagens, seleção ou interações existentes. Verificação renderizada autenticada permanece sujeita a ambiente descartável disponível.

## Design Notes

Use pista de overflow apenas quando houver conteúdo além do viewport; evite uma decoração que sugira rolagem quando a lista cabe inteira. A seleção deve permanecer fora do eixo rolável horizontal. Reutilizar tokens semânticos existentes e manter o visual nos dois temas.

## Plan Change Log

## Review Triage Log

Quick review: no findings.
