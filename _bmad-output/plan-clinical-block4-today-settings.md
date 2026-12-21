---
title: 'CRM clínico: reduzir sobrecarga no Hoje e revisar Configurações'
type: refactor
ticket: ''
created: '2026-12-21'
status: built
baseline_revision: '7cdbd437436306ac1dc4e8e833f0a783310dcbc2'
route: full
route_source: pinned
risk: low
review: quick
review_source: pinned
lenses_ran: [quick]
review_loop_iteration: 0
context:
  - docs/ux/PLANO_CORRECAO_PRIORIZADO_CRM_CLINICO.md
  - docs/verticals/PSYCHOLOGY_CLINIC.md
  - src/config/today.ts
  - src/components/today/TodayView.tsx
  - src/components/settings/SchedulingSettings.tsx
---

<frozen-after-approval reason="human-owned intent - do not modify unless human renegotiates">

## Intent

**Problem:** O painel clínico Hoje pode renderizar dezenas de horários de amanhã numa lista longa, disputando a atenção das ações do dia. A hierarquia da Agenda em Configurações já usa subtópicos, mas o bloco precisa preservar esse acesso contextual e confirmar que não há regressão enquanto o Hoje é compactado.

**Approach:** Limitar a prévia de amanhã aos próximos cinco horários, manter o total do dia e o link para abrir a Agenda, e informar quando a lista completa foi resumida. Manter intactos os avisos de origem, envio de lembretes, estados vazios e falhas; revisar visualmente a área de configurações sem mover regras ou controles.

## Boundaries & Constraints

**Always:** Preservar organização/tenant, permissões, consultas, cálculos, ordenação temporal, ações de lembrete, links para ficha e Agenda, estados de carregamento/vazio/erro, acessibilidade e o layout clínico care. Manter a Agenda como origem oficial indicada pelo sistema e os subtópicos existentes de Configurações.

**Never:** Alterar CRM comercial, integrações, dados, RBAC, cobrança, presença, filtros, lembretes, política de acesso ou regras de agenda. Não publicar produção nem usar navegador/infraestrutura hospedada com dados clínicos reais. Não reduzir o total nem esconder falhas sob estado vazio.

## I/O & Edge-Case Matrix

| ID | Scenario | Input / State | Expected Output / Behavior | Error Handling |
|----|----------|--------------|---------------------------|----------------|
| UX-01 | Amanhã com muitos horários | Mais de cinco horários ordenados | Mostrar os cinco primeiros, preservar total e indicar que a prévia foi resumida; link abre Agenda completa | Não ocultar falha de leitura |
| UX-02 | Amanhã com até cinco horários | Lista curta | Mostrar todos os horários sem texto de resumo enganoso | Lista vazia mantém estado vazio atual |
| UX-03 | Consulta indisponível | `tomorrow` nulo | Mostrar mensagem de falha distinta do estado vazio, sem inventar zero | Preservar a indicação de falha |
| UX-04 | Agenda de origem externa | Horários do Clínica Total | Não mostrar status nem ação de lembrete do CRM; preservar aviso de origem | Preservar somente leitura |
</frozen-after-approval>

## Code Map

- `src/config/today.ts` -- limites de apresentação do Hoje. Adicionar limite da prévia aqui, sem alterar agregação nem lista de lembretes.
- `src/components/today/TodayView.tsx` -- `TomorrowPanel` já mostra o total, link, origem, ações e lista. Limitar somente os itens renderizados e manter `overview.tomorrow` completo para `DoNowPanel`/ações.
- `src/components/settings/SchedulingSettings.tsx` -- `SCHEDULING_AREAS` apresenta provedor, serviços, planos, unidades, profissionais, horários, lembrete, avisos, pagamento e áudio; lista de lacunas contextual já oferece navegação por área. Reutilizar como está.
- `src/app/(dashboard)/settings/client-page.tsx` -- hierarquia clínica por abas; verificar visualmente sem alterar formulários ou permissões.

## Tasks & Acceptance

**Execution:**
- [x] `src/config/today.ts` -- declarar limite de cinco horários para a prévia -- centraliza a decisão visual.
- [x] `src/components/today/TodayView.tsx` -- renderizar só a prévia limitada, informar quando há mais itens e manter contagem/link/origem/ações -- reduz altura sem perder o caminho à Agenda completa.
- [ ] `src/components/settings/SchedulingSettings.tsx` e `src/app/(dashboard)/settings/client-page.tsx` -- conferir a hierarquia clínica no navegador -- bloqueado até haver Preview sintética.
- [x] `docs/ux/PLANO_CORRECAO_PRIORIZADO_CRM_CLINICO.md` -- registrar implementação e bloqueio de verificação.

**Acceptance Criteria:**
- UX-01: WHEN amanhã tem mais de cinco horários, THE SYSTEM SHALL mostrar somente os cinco primeiros, o total real e um caminho claro para a Agenda completa.
- UX-02: WHEN há zero horários ou falha de leitura, THE SYSTEM SHALL preservar estados distintos e não comunicar falha como zero.
- UX-03: WHEN a agenda vem do Clínica Total, THE SYSTEM SHALL preservar o aviso de origem e não sugerir que o CRM enviará lembretes.
- UX-04: WHEN Configurações clínicas é aberta, THE SYSTEM SHALL manter os subtópicos da Agenda legíveis e oferecer acesso contextual às áreas pendentes.
- UX-05: WHEN Hoje renderiza, THE SYSTEM SHALL manter as ações que pedem resposta da equipe antes das listas informativas longas.

## Implementation Notes

O helper ordena uma cópia por início, retorna os cinco horários mais cedo e a quantidade restante; o modelo completo continua intacto para contagens e ações. `TomorrowPanel` usa somente a fatia visual e anuncia a redução se houver mais horários. Configurações já tem dez áreas explícitas, navegação sticky no desktop e atalhos contextuais da lista de lacunas; não precisou de alteração funcional.

Build local e 10 testes focados passaram. **Preview/QA visual bloqueados:** as variáveis Supabase do projeto Vercel têm escopo Production e Preview, portanto a implantação pode usar a mesma fonte clínica. Exige ambiente descartável e sintético para retomar.

## Design Notes

O corte é apenas de apresentação: a lista completa continua no estado carregado do servidor para contagem e ações. Cinco linhas mantêm uma amostra útil sem transformar o painel em segunda Agenda. O resumo só aparece quando há itens além da prévia; o link existente continua levando à Agenda completa.

## Verification

**Commands:**
- `git diff --check` -- expected: sem erros de whitespace.
- `npm run build` -- expected: build de produção local concluído sem erro.

**Manual checks (if no CLI):**
- Na Preview autorizada e isolada, uma única conferência visual autenticada do Hoje com agenda preenchida: total correto, no máximo cinco linhas, texto de resumo e link; estados vazio/erro preservados no código. Conferir também navegação da Agenda em Configurações, sem salvar alterações.

## Plan Change Log

## Review Triage Log

- `patch` — `src/config/today.ts:212` — a revisão confirmou que ordenar a prévia pela prioridade dos lembretes podia omitir horários mais cedo; a cópia apresentada agora é ordenada pelo início, e um teste cobre lista fora de ordem.
