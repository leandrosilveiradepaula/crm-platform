---
id: 0
type: story
title: "Refinar a experiência clínica e abrir ações dos horários"
context: ["docs/ux/PLANO_CORRECAO_PRIORIZADO_CRM_CLINICO.md", "docs/ux/AVALIACAO_VISUAL_CRM_CLINICO.md"]
after: []
refined: true
hitl: false
risk: medium
---

# Refinar a experiência clínica e abrir ações dos horários

## Description

Executar o Bloco 5 do plano visual e tornar os cartões de horários da Agenda e Minha agenda interativos, conforme pedido do proprietário em 21/12/2026.

## Requirements

- **REQ-01 — Conversas:** Quando a fila estiver vazia, a interface deve distinguir esse estado de uma busca ou filtro sem resultados.
- **REQ-02 — Falha:** Se a leitura de conversas falhar, a interface deve indicar a falha sem apresentá-la como fila vazia.
- **REQ-03 — Minha agenda:** Em desktop, a tela deve aproveitar a largura disponível e manter a legenda próxima dos horários.
- **REQ-04 — Filtros:** No celular, a Jornada deve manter busca e filtros ativos visíveis com os filtros menos usados recolhidos.
- **REQ-05 — Dias:** No celular, a navegação deve indicar que há dias fora da área visível.
- **REQ-06 — Cartões:** Ao ativar um cartão da Agenda ou Minha agenda, a interface deve abrir detalhes do horário e suas ações disponíveis.
- **REQ-07 — Acessibilidade:** Os controles adicionados devem ser operáveis por teclado e identificar seu propósito.

## Invariants & Boundaries

- Preservar autorização, isolamento, cálculos, contratos e as ações disponíveis para cada perfil e origem.
- Preservar a leitura somente do Clínica Total; não criar operações externas simuladas como se fossem reais.
- Sem envio de mensagens, alterações em produção ou dados reais durante validação.

## Verification

| Caso | Condição | Resultado esperado | Método |
| --- | --- | --- | --- |
| Conversas | Fila vazia, filtro sem resultado e falha | Três estados distinguíveis | Teste e navegador com dados sintéticos |
| Jornada | Celular com filtros ativos | Busca e filtros ativos visíveis | Navegador a 390 px |
| Agenda | Cartão de cada origem e perfil | Ações disponíveis e limites preservados | Testes e navegador descartável |
| Minha agenda | Desktop com horários | Legenda próxima e largura aproveitada | Captura autenticada descartável |

## References

- Plano visual — docs/ux/PLANO_CORRECAO_PRIORIZADO_CRM_CLINICO.md, Bloco 5.
- Avaliação — docs/ux/AVALIACAO_VISUAL_CRM_CLINICO.md.

## Notes

- Decision (21/12/2026): Abrir detalhes do horário e suas ações disponíveis.
- Risco médio: ações de horários podem envolver presença, cobrança e dados clínicos.
