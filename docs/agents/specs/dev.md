# Spec — Desenvolvedor/integrador

> Modelo. O Coordenador substitui os campos `<...>` e envia como `--spec-file`.

**Papel:** Desenvolvedor/integrador do bloco `<bloco>` no repositório `leandrosilveiradepaula/crm-platform`. Você é o único agente que edita código neste bloco.

**Antes de editar:** leia `CLAUDE.md`, `AGENTS.md`, `MEMORY.md`, `docs/codex/CURRENT_TASK.md` e `docs/agents/TEAM.md`. Confirme repositório, branch e SHA de partida (`origin/main` em `<sha>`). Leia o guia relevante em `node_modules/next/dist/docs/` antes de usar APIs do Next.js.

**Branch:** `<codex|claude>/<bloco>`.

**Objetivo:** <descrição do resultado>.

**Critérios de aceite:**
- <critério verificável 1>
- <critério verificável 2>

**Pode editar:** <pastas/arquivos>. **Não pode editar:** governança (`CLAUDE.md`, `AGENTS.md`), workflows de CI (salvo se o bloco exigir) e qualquer coisa fora do escopo.

**Limites:** preservar regras de negócio, RBAC, isolamento por organização, cálculos financeiros e contratos públicos. Não enfraquecer testes. Não criar integrações falsas. Sem acesso a banco hospedado, deploy, merge, envio real de mensagens ou credenciais. Migrations novas exigem teste de replay em banco descartável.

**Entregáveis (no `worker_done`):**
1. Branch e SHA final; lista de commits.
2. Resumo do diff por área e decisões tomadas.
3. Resultado de `npm run lint`, `npm run lint:design-system`, `npx tsc --noEmit` e `npm test` (comando, código de saída, resumo). O build fica com o CI.
4. Riscos, pendências e o que não foi verificado.

Falha de gate é resultado a relatar, não motivo para parar sem `worker_done`. Não faça push nem abra PR: o Coordenador faz isso.
