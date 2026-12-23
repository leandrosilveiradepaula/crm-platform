# Continuidade — CRM Platform

Atualizado em 23/12/2026. Este arquivo registra o estado conferido nesta data; o [documento anterior à atualização](https://github.com/leandrosilveiradepaula/crm-platform/blob/0f792a26c2b162787c17af75120b9144dc91d17d/docs/codex/CURRENT_TASK.md) permanece no histórico Git. Informações de ambiente e filas podem mudar.

## Estado confirmado

- `main`: merge da PR #97 em `0f792a26c2b162787c17af75120b9144dc91d17d`. O CI de `main` (`validate`) passou e o deployment de produção (`https://crm-platform-alpha.vercel.app`) concluiu; a resposta pública de `/login` retornou HTTP `200` (isso não comprova jornadas autenticadas no site).
- **Supabase hospedado (`crm-homologacao`, ref `hccjfisaxvgwopktzhjd`):** todas as migrations do repositório até `20270115000000_platform_patient_credits.sql` estão aplicadas e conferidas por leitura (RLS habilitado nas tabelas novas, sem privilégios de tabela ou função para `anon` e `authenticated`).
- **Ciclo de cobranças e créditos (A1 + planos + OFX + A2):** implementados e integrados até a PR #97 — regra única de consulta cobrável, políticas configuráveis por paciente, cobrança líquida com abatimento/reserva de crédito, quitação integral com crédito, retenção de saldo excedente, revisão individual de créditos históricos, envio manual/automático com consentimento, solicitação de Pix bancário, conciliação OFX persistida e encaminhamento para revisão (`old_credit_reused`) em Pix substituído com crédito reutilizado.
- **Agenda:** cartões abrem detalhes. Na fonte Clínica Total, agendar, remarcar, cancelar e presença continuam somente leitura; a agenda CRM usa suas permissões e horários. A troca de fonte não importa agendamentos. “Winnicott” pode ser o nome da filial retornado como unidade; não presumir unidade física.

## Pendências em aberto

1. **Validação com dados de teste no site:** aguarda definição do proprietário de data inicial (`startsOn`), dados do recebedor Pix de teste e paciente de teste com plano para validar visualmente no ambiente publicado os fluxos de cobrança, avisos após alteração na agenda e conciliação Pix. Não cadastrar valores fictícios em configuração compartilhada nem enviar mensagens reais sem esses dados.
2. **Lacunas funcionais financeiras (a decidir):**
   - Registro de conclusão/baixa de devoluções (`refund`) na Revisão Financeira (atualmente apenas a decisão é registrada).
   - Pagamento parcial no banco implementado (migration `20270117000000`, aplicada no Supabase hospedado em 23/12/2026): crédito OFX menor que o saldo da cobrança aberta fica registrado como parcial; as consultas só são baixadas quando a soma igualar a cobrança. Parcial em cobrança substituída ou baixada manualmente vai para a Revisão de pagamentos. Exige TxID no extrato para sugerir a cobrança.
   - Eventual integração bancária (Pix dinâmico / API Bradesco); o fluxo atual usa Pix estático e conciliação manual/OFX.
3. **Integrações externas (congeladas / sem validação real):** não alterar a integração do Clínica Total sem pedido explícito; escrita na agenda externa e disparo real pelo WhatsApp oficial seguem sem validação em produção.
4. **Higiene opcional de PRs antigas e itens herdados:** ver tabela abaixo; também seguem como débito herdado da origem (não bloqueantes para a operação clínica) a proteção de senhas vazadas no painel do Supabase, dependência `xlsx`, índices de chaves estrangeiras e políticas RLS antigas, estoque simulado em `distributorConnect.ts`, validade fixa no estudo de preços web e proposta pública sem marca da organização.

## Revisão das PRs antigas abertas

| PR | Avaliação | Próximo passo recomendado |
|---|---|---|
| [#85](https://github.com/leandrosilveiradepaula/crm-platform/pull/85) | Superada e conflitante; limita autorização de cobrança por WhatsApp ao plano mensal, enquanto o `main` a permite para qualquer plano. | Encerrar sem integrar. |
| [#89](https://github.com/leandrosilveiradepaula/crm-platform/pull/89) | Rascunho documental anterior às mudanças recentes da navegação e das filas financeiras. | Manter só como referência histórica ou encerrar. |
| [#27](https://github.com/leandrosilveiradepaula/crm-platform/pull/27) | Altera apenas seed de demonstração antigo, sem revalidação com o modelo atual. | Revalidar em ambiente descartável se necessário, ou encerrar. |
| [#7](https://github.com/leandrosilveiradepaula/crm-platform/pull/7) | Conflitante; propõe cron horário incompatível com o plano diário no `vercel.json` atual. | Encerrar ou reavaliar separadamente caso mude o plano da Vercel. |
| [#3](https://github.com/leandrosilveiradepaula/crm-platform/pull/3) | Rascunho antigo de QA hospedado com Preview, superado pelo fluxo atual de QA local descartável. | Encerrar ou reavaliar apenas se houver staging próprio. |

## Restrições e referências

- Preservar permissões, isolamento, dados e cálculos financeiros. Envio de cobrança exige autorização registrada para o telefone atual; confirmação de pagamento exige conferência bancária.
- Não criar Preview por preferência atual. Não usar banco hospedado para fixtures ou jornadas de teste; usar infraestrutura descartável e dados sintéticos.
- A [revisão financeira](../verticals/BILLING_REVIEW.md) descreve regras e limitações. O histórico anterior a 16/12 está em [CURRENT_TASK histórico](../history/2026-12-16-CURRENT_TASK.md).
