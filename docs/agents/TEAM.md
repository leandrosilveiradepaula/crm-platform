# Time de agentes do crm-platform

Este documento define como Claude, Codex e Antigravity trabalham juntos neste repositório, coordenados pelo Orca. Ele complementa `CLAUDE.md` e `AGENTS.md` e não os substitui: em caso de conflito, valem esses dois arquivos.

## Papéis

| Papel | Agente | Escreve no repositório? | Responsabilidade |
|---|---|---|---|
| Coordenador | Claude (sessão principal do usuário) | Somente `docs/codex/CURRENT_TASK.md`, `MEMORY.md` e `docs/agents/` | Define o bloco, escreve as specs, despacha os workers pelo Orca, consolida evidências, abre a PR draft e relata o estado ao proprietário. |
| Desenvolvedor/integrador | Codex **ou** Claude (alterna por bloco) | Sim, apenas na worktree/branch do bloco | Implementa o bloco inteiro, com testes, em commits coesos. É o único que edita código no bloco. |
| Revisor | Antigravity (`gemini-4-hydrogen`) | Não | Revisão de código do diff do bloco, somente leitura. |
| Verificador/QA | O agente que não for o desenvolvedor no bloco | Não (só executa gates) | Executa os gates no SHA candidato e relata resultados reproduzíveis. |

### Alternância do desenvolvedor

- O coordenador escolhe o desenvolvedor no início de cada bloco e registra a escolha em `docs/codex/CURRENT_TASK.md`, na seção do bloco (`Dev: codex` ou `Dev: claude`).
- Padrão: alternar a cada bloco. Exceção: correções de um bloco ainda aberto ficam com o mesmo desenvolvedor.
- O outro agente assume o papel de Verificador no mesmo bloco. Assim quem verifica nunca é quem implementou.
- Branches seguem o prefixo do desenvolvedor: `codex/<bloco>` ou `claude/<bloco>`.

## Fluxo de um bloco

1. **Planejar** (Coordenador): ler `AGENTS.md`, `MEMORY.md`, `docs/codex/CURRENT_TASK.md`; definir escopo, critérios de aceite, o que não está autorizado e o desenvolvedor. Atualizar `CURRENT_TASK.md`.
2. **Desenvolver** (Dev): worker Orca em worktree nova (`--worktree new-child`), spec a partir de `docs/agents/specs/dev.md`. Entrega: branch com commits, gates locais executados, resumo do diff.
3. **Revisar e verificar em paralelo**:
   - Revisor: spec de `docs/agents/specs/review.md`, na worktree do Dev, somente leitura.
   - Verificador: spec de `docs/agents/specs/qa.md`, na worktree do Dev, executando gates sem editar.
4. **Corrigir** (Dev): o Coordenador envia ao mesmo worker do Dev (`orca orchestration send`) as constatações confirmadas. Sugestões do Revisor não são aplicadas automaticamente: o Coordenador triagem cada uma e só repassa as que se confirmam no código.
5. **Reverificar**: o Verificador roda novamente os gates no novo SHA. Repetir 4–5 até não haver falha bloqueante (máximo de 3 ciclos; depois disso, escalar ao proprietário).
6. **Entregar** (Coordenador): push da branch, PR **draft** com escopo, SHA, evidências, riscos e pendências; atualizar `CURRENT_TASK.md` e `MEMORY.md`.
7. **Merge**: sempre humano.

O time executa o ciclo 1–6 sem pedir confirmação a cada etapa.

## Paradas obrigatórias (pedir ao proprietário)

- Merge, deploy ou qualquer release.
- Qualquer escrita no Supabase hospedado, inclusive aplicar migration (exceto a exceção vigente descrita em `CLAUDE.md`).
- Criar recursos com custo, novos projetos, repositórios ou integrações reais; envio de mensagens reais (WhatsApp, e-mail) ou chamadas a bancos.
- Escrita no repositório de origem `crm-infodive`.
- Divergência entre Revisor e Verificador que mude o escopo do bloco, ou terceiro ciclo de correção sem sucesso.

## Gates do Verificador

Executados no SHA exato da worktree do Dev, sem alterar arquivos:

| Gate | Comando |
|---|---|
| Dependências | `npm ci` |
| Lint | `npm run lint` |
| Design System | `npm run lint:design-system` |
| Tipos | `npx tsc --noEmit` |
| Testes | `npm test` |
| Build | `npm run build` |
| Migrations (quando o bloco toca `supabase/`) | Replay completo em PostgreSQL/Supabase local descartável e verificação de RLS, grants e RPCs. Replay parcial não conta como prova. |
| E2E autenticado (quando o bloco toca interface ou jornadas) | Workflow de QA autenticado no GitHub Actions do SHA, ou `npm run test:e2e` contra stack local descartável. |

CI verde ou contagem de testes não basta como aceite: o relatório informa o que foi implementado, testado, aprovado ou bloqueado, com evidência.

## Automação recorrente

| Nome no Orca | Agente | Quando | O que faz |
|---|---|---|---|
| `crm-platform: revisão diária de PRs` | Antigravity (`gemini-4-hydrogen`) | Dias úteis, 09:00 (America/Sao_Paulo) | Lista as PRs abertas e revisa, em modo leitura, as que tiveram commits novos desde a última revisão. Não comenta no GitHub, não edita e não faz push; o relatório fica no histórico da automação no Orca. |

Gerenciar: `orca automations list`, `orca automations runs --id <id>`, `orca automations edit --id <id> --disabled`.

## Como iniciar um bloco

Peça ao Coordenador, por exemplo: “Inicie o bloco P4 — <objetivo> com o time.” O Coordenador escreve as specs em arquivos temporários a partir dos modelos em `docs/agents/specs/` e despacha:

```text
orca orchestration worker-start --environment local --agent <codex|claude> --worktree new-child --name <bloco> --task-title "Dev: <bloco>" --spec-file <dev-spec>
orca orchestration worker-start --environment local --agent antigravity --model gemini-4-hydrogen --worktree <worktree-do-dev> --task-title "Review: <bloco>" --spec-file <review-spec>
orca orchestration worker-start --environment local --agent <o outro> --worktree <worktree-do-dev> --task-title "QA: <bloco>" --spec-file <qa-spec>
```
