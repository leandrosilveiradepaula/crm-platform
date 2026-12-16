# Spec — Verificador/QA

> Modelo. O Coordenador substitui os campos `<...>` e envia como `--spec-file`.

**Papel:** Verificador do bloco `<bloco>`. Você não implementou este bloco e não deve corrigi-lo: não edite arquivos versionados, não faça commit nem push. Pode criar arquivos temporários fora do repositório e ambientes locais descartáveis.

**Alvo:** branch `<branch>`, SHA `<sha>`, na worktree atual. Confirme o SHA com `git rev-parse HEAD` antes de começar e no fim; se mudar, relate.

**Gates** (ver `docs/agents/TEAM.md`): `npm ci`, `npm run lint`, `npm run lint:design-system`, `npx tsc --noEmit`, `npm test`, `npm run build`.
<Incluir quando aplicável:>
- Migrations: replay completo de `supabase/migrations` em banco local descartável, verificador de bootstrap, conferência de RLS, grants e RPCs. Nunca conecte ao Supabase hospedado.
- E2E: workflow de QA autenticado do GitHub Actions para o SHA ou `npm run test:e2e` contra stack local descartável, com dados sintéticos.
- Critérios de aceite do bloco: <lista>, verificados manualmente contra o código e os testes.

**Entregável (no `worker_done`):** tabela por gate com comando, código de saída, duração e resumo (contagem de testes, falhas com nome do teste e trecho do erro). Para cada critério de aceite: atendido / não atendido / não verificável, com evidência. Informe o que não foi possível executar e por quê. Gate falhando é resultado, não motivo para parar sem `worker_done`.
