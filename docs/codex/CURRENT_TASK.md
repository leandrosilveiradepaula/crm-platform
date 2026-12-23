# Continuidade — CRM Platform

Atualizado em 23/12/2026 (após a PR #100). Este arquivo registra o estado conferido nesta data; o [documento anterior à atualização](https://github.com/leandrosilveiradepaula/crm-platform/blob/0f792a26c2b162787c17af75120b9144dc91d17d/docs/codex/CURRENT_TASK.md) permanece no histórico Git. Informações de ambiente e filas podem mudar.

## Estado confirmado

- `main`: contém as PRs #97 a #100 (créditos A2, baixa de devolução, pagamento parcial e a autorização de merge/migrations em `CLAUDE.md`). Último CI de produção conferido na PR #97: O CI de `main` (`validate`) passou e o deployment de produção (`https://crm-platform-alpha.vercel.app`) concluiu; a resposta pública de `/login` retornou HTTP `200` (isso não comprova jornadas autenticadas no site).
- **Supabase hospedado (`crm-homologacao`, ref `hccjfisaxvgwopktzhjd`):** todas as migrations do repositório até `20270117000000_platform_partial_pix_payments.sql` estão aplicadas e conferidas por leitura (RLS habilitado nas tabelas novas, sem privilégios de tabela ou função para `anon` e `authenticated`).
- **Ciclo de cobranças e créditos (A1 + planos + OFX + A2):** implementados e integrados até a PR #97 — regra única de consulta cobrável, políticas configuráveis por paciente, cobrança líquida com abatimento/reserva de crédito, quitação integral com crédito, retenção de saldo excedente, revisão individual de créditos históricos, envio manual/automático com consentimento, solicitação de Pix bancário, conciliação OFX persistida e encaminhamento para revisão (`old_credit_reused`) em Pix substituído com crédito reutilizado.
- **Agenda:** cartões abrem detalhes. Na fonte Clínica Total, agendar, remarcar, cancelar e presença continuam somente leitura; a agenda CRM usa suas permissões e horários. A troca de fonte não importa agendamentos. “Winnicott” pode ser o nome da filial retornado como unidade; não presumir unidade física.

## Pendências em aberto

1. **Validação com dados de teste no site:** aguarda definição do proprietário de data inicial (`startsOn`), dados do recebedor Pix de teste e paciente de teste com plano para validar visualmente no ambiente publicado os fluxos de cobrança, avisos após alteração na agenda e conciliação Pix. Não cadastrar valores fictícios em configuração compartilhada nem enviar mensagens reais sem esses dados.
2. **Lacunas funcionais financeiras (a decidir):**
   - Baixa de devolução (`refund`) implementada na Revisão Financeira (migration `20270116000000`, aplicada no Supabase hospedado em 23/12/2026).
   - Pagamento parcial no banco implementado (migration `20270117000000`, aplicada no Supabase hospedado em 23/12/2026): crédito OFX menor que o saldo da cobrança aberta fica registrado como parcial; as consultas só são baixadas quando a soma igualar a cobrança. Parcial em cobrança substituída ou baixada manualmente vai para a Revisão de pagamentos. Exige TxID no extrato para sugerir a cobrança.
   - Eventual integração bancária (Pix dinâmico / API Bradesco); o fluxo atual usa Pix estático e conciliação manual/OFX.
3. **Integrações externas (congeladas / sem validação real):** não alterar a integração do Clínica Total sem pedido explícito; escrita na agenda externa e disparo real pelo WhatsApp oficial seguem sem validação em produção.
4. **Itens herdados da origem:** as PRs antigas #85, #27, #7, #3 e #89 foram encerradas em 23/12/2026; o estoque simulado (`distributorConnect.ts`) foi removido e a dependência `xlsx` foi trocada por `read-excel-file` (somente `.xlsx` e `.csv`, `.xls` deixou de ser aceito). Seguem como débito herdado da origem (não bloqueantes para a operação clínica) a proteção de senhas vazadas no painel do Supabase, índices de chaves estrangeiras e políticas RLS antigas, validade fixa no estudo de preços web e proposta pública sem marca da organização.

## Restrições e referências

- Preservar permissões, isolamento, dados e cálculos financeiros. Envio de cobrança exige autorização registrada para o telefone atual; confirmação de pagamento exige conferência bancária.
- Não criar Preview por preferência atual. Não usar banco hospedado para fixtures ou jornadas de teste; usar infraestrutura descartável e dados sintéticos.
- A [revisão financeira](../verticals/BILLING_REVIEW.md) descreve regras e limitações. O histórico anterior a 16/12 está em [CURRENT_TASK histórico](../history/2026-12-16-CURRENT_TASK.md).
