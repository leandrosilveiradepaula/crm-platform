# CRM Platform — memory

## Visual Bloco 4 (21/12/2026)

Agenda do painel Hoje limita as prévias de hoje e amanhã a cinco horários, mantendo totais e acesso à Agenda completa. A Preview foi publicada a pedido do proprietário; Preview e Production compartilham a configuração Supabase, então QA autenticado em navegador continua exigindo infraestrutura descartável com dados sintéticos.

Resumo em 16/12/2026. O histórico completo, com SHAs, contagens e evidências de cada bloco, está em `docs/history/2026-12-16-MEMORY.md`: consulte só quando precisar do detalhe. Mantenha este arquivo curto (fatos duráveis, não relato de execução).

## Base e origem

- Plataforma importada do CRM Infodive no SHA `5e3bf3dfcabba6200f02e53ffef0bce919e92675` (árvore `de0085db57c53d0f7a324b656c4ce8f219e76be6`), somente leitura. Importação (PR #1) mergeada. Evidências: `docs/handoff/`.
- Três scripts da origem pública têm chave `service_role` literal (excluídos daqui); a rotação foi recomendada e o proprietário adiou.
- Identidade em `src/config/brand.ts` e `app_settings.organization`. `billing_entity='infodive'` é constante de compatibilidade.
- O banco da origem foi conferido; diferenças restantes são deliberadas (`docs/handoff/SCHEMA_COMPARISON.md`). `deals.expected_close_date` fica `date` por decisão do proprietário.

## Regras técnicas a manter

- Ação de servidor nunca repassa objeto do navegador a `.update()`/`.insert()`: use `pickFields`/`withoutProtected` (`src/lib/pick-fields.ts`) e `requirePermission`. `LeadService.updateLead` não aceita `organization_id` do cliente.
- Testes de server actions carregam módulos sem o alias `@/`: módulos importados por `settings/actions.ts`, `SettingsService` e `productClassification` usam import relativo para `config/vocabulary`.
- Segmento é configuração da organização (vocabulário, funil, workspace), nunca nome de cliente no código. Só rótulos mudam; valores armazenados ficam.
- Na tela clínica do Agente IA, configuração do canal não comprova atendimento ativo; mantenha-a separada da prontidão e preserve leitura indisponível como estado próprio. Na Agenda, rótulos de totais identificam período e filtros; falha de leitura nunca vira zero.
- Textos, logo, prints e chaves de clientes nunca entram no repositório. A chave do Clínica Total é de produção.
- Clínica Total: o CRM só lê (GET). Marcar e desmarcar seguem desligados até o teste com a clínica.
- Pix: só Administrador e Financeiro confirmam pagamento, depois de conferir o extrato; gerente só consulta. Não há integração bancária nem baixa automática. Comprovante e leitura por IA nunca dão baixa.
- Planos de pagamento: todos têm o mesmo peso, nenhum é especial (regra de 19/12/2026). Sem plano, a ficha não mostra nada de plano. Os nomes `monthly_*` do banco ficam.
- Cobranças: uma consulta nunca fica em duas cobranças ativas; a nova substitui a aberta sem apagar, e o código Pix antigo continua pagável (quita só as consultas dele). O banco garante a regra, não só a tela.
- Automações de cobrança ficam desligadas por padrão; todo envio de cobrança por WhatsApp, manual ou automático, exige autorização por paciente vinculada ao telefone; falha ambígua vai para revisão e não é repetida sozinha.
- Um link manual de cobrança representa tentativa pendente; somente a confirmação explícita da equipe registra envio. Registrar que não enviou exige conferir a conversa e não altera o pagamento.
- Créditos de pacientes (A2): créditos históricos passam por conferência individual do Financeiro antes de ficarem disponíveis; abatimento parcial reserva crédito na cobrança Pix e quitação integral não gera Pix; excedente permanece no saldo do paciente; Pix substituído cujo crédito já foi reutilizado vai para revisão (`old_credit_reused`) sem baixar consultas.

## Primeiro cliente: clínica de psicologia

- Winnicott, plataforma genérica. Proposta: marco 15/01/2027 com agente de IA + central humana no WhatsApp, jornada do paciente no Kanban e integração com o Clínica Total (agenda e prontuário oficiais). Detalhes em `docs/verticals/PSYCHOLOGY_CLINIC.md`.
- O proprietário quer ver proposta antes de mudanças grandes de interface.
- Lembretes de hora em hora não cabem no cron (plano gratuito da Vercel é diário).

## Pendências herdadas

- Proteção de senhas vazadas (só o proprietário liga), `xlsx` sem correção, chaves estrangeiras sem índice e políticas lentas.
- Estoque simulado em `distributorConnect.ts`, validade fixa no estudo de preços web, exemplos de TI em prompts de IA, proposta pública sem marca da organização.
- Revisão visual humana das telas e capturas.
- ESLint geral tinha erro preexistente em `src/components/layout/DashboardShell.tsx` (confirmar se persiste).

## Ambiente e operação

- Lane de QA hospedado desligada. QA autenticado roda no GitHub Actions sobre Supabase descartável; o executor local tem pouco disco para a stack completa.
- O acesso ao projeto hospedado `crm-homologacao` (`hccjfisaxvgwopktzhjd`) funciona via Supabase CLI (`supabase db push --skip-vault --remote ...` com aprovação do proprietário e `supabase db query --read-only --remote ...`); conexões TCP diretas permanecem recusadas no executor local.
- Prints locais exigem Docker iniciado à mão, Supabase CLI via npx e `SUPABASE_INTERNAL_IMAGE_REGISTRY=docker.io`.

## Time de agentes (16/12/2026)

Claude coordena; Codex desenvolve por padrão (Claude como reserva por limite de uso); Claude Opus revisa uma vez por bloco; QA só se o bloco criar migration. Fluxo em `docs/agents/TEAM.md`, modelos e esforço em `docs/agents/team.json`. Merge, deploy e escrita no banco hospedado são sempre do proprietário.

## Próxima ação

Ver `docs/codex/CURRENT_TASK.md`.
