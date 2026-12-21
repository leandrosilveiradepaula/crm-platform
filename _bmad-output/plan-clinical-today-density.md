---
title: 'Reduzir a densidade da Agenda de hoje'
type: refactor
ticket: ''
created: '2026-12-21'
status: built
baseline_revision: '0176f7ecc0daf24bb335710a5fb41234fdde4bed'
route: oneshot
route_source: pinned
risk: low
review: quick
review_source: pinned
lenses_ran: [quick]
review_loop_iteration: 0
context:
  - docs/ux/PLANO_CORRECAO_PRIORIZADO_CRM_CLINICO.md
  - src/config/today.ts
  - src/components/today/TodayView.tsx
---

## Intent

**Problem:** A tela Hoje apresenta uma lista longa de horários, consumindo espaço e competindo com os painéis de acompanhamento. **Approach:** Limitar a lista visível a cinco próximos horários, mostrar um resumo com o total e levar à Agenda completa; quando não houver horários futuros, apresentar os horários mais recentes do dia.

## Code Map

- `src/config/today.ts` — regras puras e limite para selecionar uma prévia cronológica sem alterar o conjunto completo de horários.
- `src/components/today/TodayView.tsx` — renderiza a prévia compacta e mantém contagem, estados vazio/erro e acesso à Agenda.
- `test/clinic-agenda-followups.test.ts` — cobre ordenação e seleção dos horários da prévia.

## Tasks & Acceptance

- [ ] Limitar a lista do Hoje a cinco horários futuros em ordem; sem futuros, mostrar até cinco horários mais recentes já ocorridos.
- [ ] Preservar total e estados atuais, adicionar resumo acessível e link à Agenda completa.
- [ ] Cobrir os limites e cenários sem futuros com teste focado.

**Acceptance Criteria:**
- WHEN Hoje tem mais de cinco horários futuros, THE SYSTEM SHALL mostrar apenas os cinco mais próximos e manter o total do dia e acesso à lista completa.
- WHEN Hoje não tem horários futuros, THE SYSTEM SHALL mostrar no máximo os cinco horários mais recentes já ocorridos.
- WHEN a lista está vazia ou indisponível, THE SYSTEM SHALL manter os estados distintos existentes.

## Implementation Notes

A redução atua somente na lista visual de Hoje. Os horários completos continuam disponíveis para contagem e acesso à Agenda. Quando há horários futuros, a lista mostra até cinco em ordem cronológica; sem futuros, mostra até cinco dos últimos do dia. Um resumo anuncia o recorte e a separação AGORA permanece quando existem horários passados e futuros. Os estados de erro e vazio continuam iguais. Arquivos alterados: `src/config/today.ts`, `src/components/today/TodayView.tsx` e `test/clinic-agenda-followups.test.ts`.\n

## Verification

**Commands:**
- `npm test -- --run test/clinic-agenda-followups.test.ts` — focused preview behavior passes.
- `npm run build` — production build passes.
- `git diff --check` — clean diff.


