# Time de agentes do crm-platform

Este documento define como Claude e Codex trabalham juntos neste repositório, coordenados pelo Orca. Ele complementa `CLAUDE.md` e `AGENTS.md` e não os substitui: em caso de conflito, valem esses dois arquivos.

## Papéis

| Papel | Agente | Escreve no repositório? | Responsabilidade |
|---|---|---|---|
| Coordenador | Claude (sessão principal do usuário) | Somente `docs/codex/CURRENT_TASK.md`, `MEMORY.md` e `docs/agents/` | Define o bloco, escreve as specs, despacha os workers pelo Orca, consolida evidências, abre a PR draft e relata o estado ao proprietário. |
| Desenvolvedor/integrador | Codex **ou** Claude (alterna por bloco) | Sim, apenas na worktree/branch do bloco | Implementa o bloco inteiro, com testes, em commits coesos. É o único que edita código no bloco. |
| Revisor | Claude (`claude-opus-5-5`, esforço `high`) | Não | Revisão de código do diff do bloco, somente leitura. |
| Verificador/QA | Claude (`claude-haiku-5-5`, esforço `low`), em sessão separada | Não (só executa gates) | Executa os gates no SHA candidato e relata resultados reproduzíveis. |

### Alternância do desenvolvedor

- O coordenador escolhe o desenvolvedor no início de cada bloco e registra a escolha em `docs/codex/CURRENT_TASK.md`, na seção do bloco (`Dev: codex` ou `Dev: claude`).
- Padrão: Codex desenvolve (poupa o limite do Claude). O Claude desenvolve só quando o proprietário pedir ou como reserva por limite de uso. Exceção: correções de um bloco ainda aberto ficam com o mesmo desenvolvedor.
- Revisor e Verificador são sempre sessões Claude separadas do desenvolvedor. Assim quem verifica ou revisa nunca é a sessão que implementou.
- Branches seguem o prefixo do desenvolvedor: `codex/<bloco>` ou `claude/<bloco>`.

### Modelo e esforço por papel

A fonte única é `docs/agents/team.json`, em `roles.<papel>.<agente>` (`developer`, `qa`, `reviewer`). O Coordenador lê o arquivo a cada despacho e passa `--model <model> --effort <effort>` ao `worker-start`; `null` usa o padrão do agente, e `effort` exige `model`. O modelo do Coordenador é o da sessão principal (`/model` no Claude Code), não deste arquivo.

- Modelos disponíveis: `orca agent models --agent <claude|codex>`.
- Esforços: Claude `low`, `medium`, `high`, `xhigh`, `max`; no Codex dependem do modelo. Um valor inválido falha no início do worker; o Coordenador relata e não troca por outro sem avisar.
- Para mudar, edite o arquivo ou peça ao Coordenador, por exemplo: “use `gpt-6.2-sol` com esforço `xhigh` para o Codex desenvolvedor”. A mudança vale para os próximos despachos e é registrada por commit.
- Um pedido pontual em um bloco (“neste bloco, QA com Haiku”) vale só para aquele bloco e não altera o arquivo.
- As automações listadas em `automations` usam o `model`/`effort` da própria entrada (ou, se ausentes, os do papel indicado); ao mudar esses valores, o Coordenador reaplica com `orca automations edit <orcaId> --extra-agent-args="--model <model> --effort <effort>"` (ou `--extra-agent-args=` para voltar ao padrão).

## Enxuto por padrão

- Esforço padrão `medium`; `high` só em migration, RLS/RBAC/RPC ou cálculo financeiro.
- Uma revisão por bloco, com o Opus; sem segunda rodada completa de revisão ou de QA.
- O Coordenador não revisa nem repete gates do CI; só coordena, consolida e relata em poucas linhas.
- Specs curtas: objetivo, SHA, critérios, limites. Sem repetir `CLAUDE.md` e `AGENTS.md`.
- Ao trocar de agente por limite, continuar da mesma worktree, sem recomeçar.

## Limite de uso e reserva

Claude e Codex têm limites de uso independentes (o Claude por janela de 5 horas; o Codex por créditos). Quando um worker para por limite, o Orca avisa com `Worker hit its usage limit`, mas não troca de agente sozinho.

1. **Reagir no mesmo ciclo.** Ao receber o aviso, o Coordenador lê o estado (`orca orchestration worker-read --dispatch <id>`) e confere em `git log` o que já foi commitado e enviado.
2. **Trocar para o agente de reserva** definido em `fallback` de `docs/agents/team.json`, com o mesmo spec, na mesma worktree: pare o worker parado (`worker-stop --dispatch <id>`) e abra outro (`worker-start --agent <reserva> --model <model> --effort <effort> --worktree <mesma> --spec-file <spec>`). `worker-start --task ... --retry-of` não aceita spec novo; use o comando sem `--task`.
3. **Informar o que já foi feito.** O spec do reserva começa com o SHA atual e a lista do que está commitado, para não repetir trabalho.
4. **Independência.** Se o reserva do Revisor ou do Verificador for o mesmo agente que desenvolveu o bloco, o Coordenador registra isso na PR; para bloco crítico, prefere esperar o limite do Claude a usar revisão não independente, salvo decisão do proprietário.
5. **Os dois no limite.** O Coordenador não repete tentativas: relata ao proprietário o horário de retorno informado pelo Orca (`resetsAt`/`continuesAt`) e o que fica parado. Recarregar créditos é decisão do proprietário.
6. **Registrar.** A troca vai em `docs/codex/CURRENT_TASK.md` (campo `Dev:` e nota da troca) e na descrição da PR.

Para reduzir a pressão no Claude, desenvolvimento e verificação podem usar o Codex como padrão quando o proprietário pedir; a revisão crítica continua no Claude Opus.

## Fluxo de um bloco

Antes de começar, o Coordenador classifica o trabalho:

| Tipo | Quando | Quem participa |
|---|---|---|
| Ajuste pequeno | Texto, estilo pontual, correção localizada | Só uma sessão, sem time |
| Bloco normal | Funcionalidade sem os critérios abaixo | Coordenador, Desenvolvedor e Revisor |
| Bloco crítico | Toca migrations, RLS/RBAC/RPC ou cálculos financeiros | Coordenador, Desenvolvedor (esforço `high`) e Revisor; o Verificador só se o bloco criar migration nova |

1. **Planejar** (Coordenador): ler `AGENTS.md`, `MEMORY.md`, `docs/codex/CURRENT_TASK.md`; definir tipo, desenvolvedor e a história que o bloco implementa (ver "BMAD e Orca"). Não ler `docs/history/` sem necessidade.
2. **Desenvolver** (Dev): worker Orca em worktree nova (`--worktree new-child`). A spec do worker é a história refinada do BMAD, mais os limites de `docs/agents/specs/dev.md`. Roda lint, lint do Design System, tipos e testes.
3. **Abrir PR draft** (Coordenador): o CI roda tipos, testes, build, Postgres e E2E.
4. **Verificar** (só se o bloco criar ou alterar migration; nos demais o CI basta): spec de `docs/agents/specs/qa.md`, cobrindo o que o CI não cobre (critérios de aceite, replay de migrations, RLS e grants).
5. **Revisar** (Revisor): depois do CI verde, spec de `docs/agents/specs/review.md`, somente leitura.
6. **Corrigir** (Dev): o Coordenador repassa ao mesmo worker apenas as constatações confirmadas no código. O CI roda de novo. Um ciclo de correção por bloco: o Coordenador confere as correções confirmadas contra o código e o CI, sem nova revisão completa. Se restar bloqueante, escalar ao proprietário.
7. **Entregar** (Coordenador): atualizar a PR com SHA, evidências, riscos e pendências; atualizar `CURRENT_TASK.md` e `MEMORY.md` de forma resumida.
8. **Merge**: sempre humano.

O time executa os passos 1 a 7 sem pedir confirmação a cada etapa. Entre blocos, limpar o contexto da sessão do Coordenador (`/clear`).

## BMAD e Orca

Um fluxo só: o BMAD planeja, o Orca executa, o repositório registra.

1. **Planejar com o BMAD.** Todo bloco novo, exceto ajuste pequeno, nasce de uma história refinada (`refined: true`) em `_bmad-output/<épico>/tickets/`, feita pela Sofia (`bmad-agent-po`). Interface nova passa antes pela Sally (`bmad-agent-ux-designer`), e bloco com migration ou cálculo financeiro, pelo Winston (`bmad-agent-architect`), cada um em conversa nova. O resultado fica em `_bmad-output/`.
2. **Executar com o Orca.** O Orca implementa: o Coordenador abre o worker (Codex por padrão, ver `team.json`) e usa a história como spec, citando o caminho do arquivo e os critérios `REQ-*` e `INV-*`. A Amelia (`bmad-build`) não implementa neste repositório, salvo pedido do proprietário.
3. **Revisar contra a história.** O Revisor confere o diff contra os critérios de verificação e as invariantes da história. Constatação fora delas é registrada como menor.
4. **Registrar num lugar só.** Ao fim do bloco o Coordenador atualiza `docs/codex/CURRENT_TASK.md` com a história, a PR e as pendências, e marca a história como entregue na PR. Decisão nova do proprietário vai à história ou ao épico (`Decision:`), nunca só ao chat.
5. **Sem história, sem bloco.** Se a história não existir, o Coordenador chama a Sofia antes de despachar. Blocos já entregues antes desta regra não precisam de história retroativa.

## Paradas obrigatórias (pedir ao proprietário)

- Merge, deploy ou qualquer release.
- Qualquer escrita no Supabase hospedado, inclusive aplicar migration (exceto a exceção vigente descrita em `CLAUDE.md`).
- Criar recursos com custo, novos projetos, repositórios ou integrações reais; envio de mensagens reais (WhatsApp, e-mail) ou chamadas a bancos.
- Escrita no repositório de origem `crm-infodive`.
- Divergência entre Revisor e Verificador que mude o escopo do bloco, ou terceiro ciclo de correção sem sucesso.

## Gates

O Dev roda dependências, lint, Design System, tipos e testes; o CI cobre build, Postgres e E2E. O Verificador, em bloco crítico, confere no SHA candidato, sem alterar arquivos, o que o CI não cobre:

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
orca orchestration worker-start --environment local --agent claude --model <qa.model> --effort <qa.effort> --worktree <worktree-do-dev> --task-title "QA: <bloco>" --spec-file <qa-spec>
```
