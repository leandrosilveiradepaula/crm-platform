# Time de agentes do crm-platform

Este documento define como Claude, Codex e GitHub Copilot trabalham juntos neste repositório, coordenados pelo Orca. Ele complementa `CLAUDE.md` e `AGENTS.md` e não os substitui: em caso de conflito, valem esses dois arquivos.

## Papéis

| Papel | Agente | Escreve no repositório? | Responsabilidade |
|---|---|---|---|
| Coordenador | Claude (sessão principal do usuário) | Somente `docs/codex/CURRENT_TASK.md`, `MEMORY.md` e `docs/agents/` | Define o bloco, escreve as specs, despacha os workers pelo Orca, consolida evidências, abre a PR draft e relata o estado ao proprietário. |
| Desenvolvedor/integrador | Codex **ou** Claude (alterna por bloco) | Sim, apenas na worktree/branch do bloco | Implementa o bloco inteiro, com testes, em commits coesos. É o único que edita código no bloco. |
| Revisor | Claude (`claude-opus-5-5`, esforço `high`) | Não | Revisão de código do diff do bloco, somente leitura. |
| Verificador/QA | GitHub Copilot (`copilot`, modelo padrão) | Não (só executa gates) | Executa os gates no SHA candidato e relata resultados reproduzíveis. |

### Alternância do desenvolvedor

- O coordenador escolhe o desenvolvedor no início de cada bloco e registra a escolha em `docs/codex/CURRENT_TASK.md`, na seção do bloco (`Dev: codex` ou `Dev: claude`).
- Padrão: alternar a cada bloco. Exceção: correções de um bloco ainda aberto ficam com o mesmo desenvolvedor.
- O Verificador é sempre o Copilot, e o Revisor é sempre uma sessão Claude separada do desenvolvedor. Assim quem verifica ou revisa nunca é a sessão que implementou.
- Branches seguem o prefixo do desenvolvedor: `codex/<bloco>` ou `claude/<bloco>`.

### Modelo e esforço por papel

A fonte única é `docs/agents/team.json`, em `roles.<papel>.<agente>` (`developer`, `qa`, `reviewer`). O Coordenador lê o arquivo a cada despacho e passa `--model <model> --effort <effort>` ao `worker-start`; `null` usa o padrão do agente, e `effort` exige `model`. O modelo do Coordenador é o da sessão principal (`/model` no Claude Code), não deste arquivo.

- Modelos disponíveis: `orca agent models --agent <claude|codex|copilot>`.
- Esforços: Claude `low`, `medium`, `high`, `xhigh`, `max`; Codex e Copilot dependem do modelo (Copilot: `none` a `max`). Um valor inválido falha no início do worker; o Coordenador relata e não troca por outro sem avisar.
- Para mudar, edite o arquivo ou peça ao Coordenador, por exemplo: “use `gpt-6.2-sol` com esforço `xhigh` para o Codex desenvolvedor”. A mudança vale para os próximos despachos e é registrada por commit.
- Um pedido pontual em um bloco (“neste bloco, QA com Haiku”) vale só para aquele bloco e não altera o arquivo.
- As automações listadas em `automations` usam o `model`/`effort` da própria entrada (ou, se ausentes, os do papel indicado); ao mudar esses valores, o Coordenador reaplica com `orca automations edit <orcaId> --extra-agent-args="--model <model> --effort <effort>"` (ou `--extra-agent-args=` para voltar ao padrão).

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
| `crm-platform: revisão diária de PRs` | Claude (`claude-sonnet-5-5`, esforço `medium`) | Dias úteis, 09:00 (America/Sao_Paulo) | Lista as PRs abertas e revisa, em modo leitura, as que tiveram commits novos desde a última revisão. Não comenta no GitHub, não edita e não faz push; o relatório fica no histórico da automação no Orca. |

Gerenciar: `orca automations list`, `orca automations runs --id <id>`, `orca automations edit <id> --disabled`. Modelo e esforço da automação vêm de `automations.daily-pr-review` em `team.json`. Antes de abrir o agente, um `--precheck` consulta o GitHub e pula a execução (`skipped_precheck`) se nenhuma PR aberta foi atualizada nas últimas 24 horas (72 às segundas). O disparo manual ignora a checagem.

## Como iniciar um bloco

Peça ao Coordenador, por exemplo: “Inicie o bloco P4 — <objetivo> com o time.” O Coordenador escreve as specs em arquivos temporários a partir dos modelos em `docs/agents/specs/` e despacha, com `--model`/`--effort` tirados de `team.json` (omitidos quando `null`):

```text
orca orchestration worker-start --environment local --agent <codex|claude> --model <developer.model> --effort <developer.effort> --worktree new-child --name <bloco> --task-title "Dev: <bloco>" --spec-file <dev-spec>
orca orchestration worker-start --environment local --agent claude --model <reviewer.model> --effort <reviewer.effort> --worktree <worktree-do-dev> --task-title "Review: <bloco>" --spec-file <review-spec>
orca orchestration worker-start --environment local --agent copilot --worktree <worktree-do-dev> --task-title "QA: <bloco>" --spec-file <qa-spec>
```
