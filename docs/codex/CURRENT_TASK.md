# Continuidade — CRM Platform

Atualizado em 23/12/2026. Este arquivo registra o estado conferido nesta data; o [documento anterior à atualização](https://github.com/leandrosilveiradepaula/crm-platform/blob/0f792a26c2b162787c17af75120b9144dc91d17d/docs/codex/CURRENT_TASK.md) permanece no histórico Git. Informações de ambiente e filas podem mudar.

## Estado confirmado

- `main`: merge da PR #97 em `0f792a26c2b162787c17af75120b9144dc91d17d`. O CI de `main` (`validate`) passou e o deployment de produção (`https://crm-platform-alpha.vercel.app`) concluiu; a resposta pública de `/login` retornou HTTP `200` (isso não comprova jornadas autenticadas no site).
- **Supabase hospedado (`crm-homologacao`, ref `hccjfisaxvgwopktzhjd`):** todas as migrations do repositório até `20270117000000_platform_partial_pix_payments.sql` estão aplicadas e conferidas por leitura (RLS habilitado nas tabelas novas, sem privilégios de tabela ou função para `anon` e `authenticated`).
- **Ciclo de cobranças e créditos (A1 + planos + OFX + A2):** implementados e integrados até a PR #97 — regra única de consulta cobrável, políticas configuráveis por paciente, cobrança líquida com abatimento/reserva de crédito, quitação integral com crédito, retenção de saldo excedente, revisão individual de créditos históricos, envio manual/automático com consentimento, solicitação de Pix bancário, conciliação OFX persistida e encaminhamento para revisão (`old_credit_reused`) em Pix substituído com crédito reutilizado.
- **Agenda:** cartões abrem detalhes. Na fonte Clínica Total, agendar, remarcar, cancelar e presença continuam somente leitura; a agenda CRM usa suas permissões e horários. A troca de fonte não importa agendamentos. “Winnicott” pode ser o nome da filial retornado como unidade; não presumir unidade física.

## Pendências em aberto

0. **Acesso aos dados dos pacientes:** implementadas as Fases 1 a 3 parciais (exclusão e exportação LGPD, auditoria, abas Agenda e Financeiro, visão reduzida da Recepção); histórico dos próprios pacientes para o Terapeuta e anotações mantidas na exclusão LGPD; CPF opcional no cadastro e na busca. Fase 3 do estudo concluída. Detalhes em [PATIENT_DATA_ACCESS_STUDY.md](../verticals/PATIENT_DATA_ACCESS_STUDY.md), seção 6.

0b. **Responsável financeiro do paciente:** implementado (cadastro na ficha, cobrança ao responsável com consentimento próprio, conversa/comprovante do responsável ligados ao paciente, "Responsável financeiro" em Recebimentos e CSV, exportação/exclusão LGPD, inclusive exclusão só do responsável a pedido dele: migration `20270122000000`, aplicada em 23/12/2026; decidido que cada paciente tem um único responsável). Migration `20270120000000` mesclada (PR #106) e aplicada no Supabase hospedado em 23/12/2026, conferida por leitura (RLS, 2 funções, gatilho, sem acesso de anon/authenticated). Ver [FINANCIAL_GUARDIAN_STUDY.md](../verticals/FINANCIAL_GUARDIAN_STUDY.md).

1. **Validação com dados de teste no site:** adiada; o sistema está em desenvolvimento e ainda não há data inicial de cobrança (`startsOn`).
2. **Lacunas funcionais financeiras (a decidir):**
   - Baixa de devolução (`refund`) implementada (migration `20270116000000`, aplicada em 23/12/2026); devolução em parcelas com comprovante implementada (migration `20270121000000`, mesclada na PR #108 e aplicada no Supabase hospedado em 23/12/2026; RLS, função nova e remoção da antiga conferidas por leitura).
   - Pagamento parcial no banco implementado (migration `20270117000000`, aplicada no Supabase hospedado em 23/12/2026): crédito OFX menor que o saldo da cobrança aberta fica registrado como parcial; as consultas só são baixadas quando a soma igualar a cobrança. Parcial em cobrança substituída ou baixada manualmente vai para a Revisão de pagamentos. Exige TxID no extrato para sugerir a cobrança.
   - Eventual integração bancária (Pix dinâmico / API Bradesco): estudo em [BANKING_INTEGRATION_WAVE2_STUDY.md](../verticals/BANKING_INTEGRATION_WAVE2_STUDY.md) (23/12/2026), sem código; o proprietário decidiu em 23/12/2026 seguir sem API bancária: o Pix de cobrança é gerado pelo CRM (estático, TxID próprio) e conferido por OFX; integração bancária fica fora do escopo até nova decisão. O fluxo atual usa Pix estático e conciliação manual/OFX.
2b. **Melhorar a sugestão do extrato OFX (aguardando exemplo):** usar o nome de quem pagou para desempatar cobranças de mesmo valor e mostrar o motivo de cada sugestão. Depende de um extrato real do banco da clínica (só o formato, sem dados pessoais) para saber se o banco informa TxID e nome; sem isso, não implementar.
3. **Integrações externas (congeladas / sem validação real):** não alterar a integração do Clínica Total sem pedido explícito; escrita na agenda externa e disparo real pelo WhatsApp oficial seguem sem validação em produção.
4. **Itens herdados da origem (fora do escopo da clínica):** as PRs antigas foram encerradas em 23/12/2026. Seguem como débito herdado da origem (não bloqueantes para a operação clínica) a proteção de senhas vazadas no painel do Supabase e as políticas RLS antigas (a dependência `xlsx` foi trocada pela `exceljs` e os índices de chaves estrangeiras foram criados na migration `20270123000000`, em 24/12/2026), estoque simulado em `distributorConnect.ts`, validade fixa no estudo de preços web e proposta pública sem marca da organização.

## Restrições e referências

- **Checks de PR (23/12/2026, pedido do proprietário):** só `validate` roda em toda PR; os de PostgreSQL só quando a PR mexe em migrations ou testes de banco. O QA autenticado local (`nextjs-local-e2e`, cerca de 20 minutos) passou a ser manual (`workflow_dispatch`): rodar antes de uma entrega ou depois de mudança grande de interface.

- Preservar permissões, isolamento, dados e cálculos financeiros. Envio de cobrança exige autorização registrada para o telefone atual; confirmação de pagamento exige conferência bancária.
- Não criar Preview por preferência atual. Não usar banco hospedado para fixtures ou jornadas de teste; usar infraestrutura descartável e dados sintéticos.
- A [revisão financeira](../verticals/BILLING_REVIEW.md) descreve regras e limitações. O histórico anterior a 16/12 está em [CURRENT_TASK histórico](../history/2026-12-16-CURRENT_TASK.md).
