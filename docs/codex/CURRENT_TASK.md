# Continuidade — CRM Platform

## Trabalho local em andamento — créditos A2 (23/12/2026)

Na branch `codex/credits-a2`, baseada no merge `c95955a` da PR #96, o abatimento de créditos (A2) está implementado e aguardando validação/PR:
- `20270115000000_platform_patient_credits.sql` cria lotes de crédito (`patient_credit_lots`), coloca créditos anteriores em conferência individual pelo Financeiro (`review_patient_credit`), captura novos créditos de cancelamentos pagos, reserva créditos nas cobranças Pix líquidas (`create_plan_pix_with_credit` / `reserve_patient_credit`), realiza quitação integral sem Pix (`settle_plan_with_patient_credit`), preserva o saldo excedente por paciente, impede emissão bruta quando há crédito disponível (`guard_charge_with_patient_credit`) e encaminha recebimentos de Pix substituído cujo crédito já tenha sido reutilizado para `old_credit_reused` sem baixar consultas automaticamente (inclusive pela conciliação OFX).
- Bloqueios e concorrência: triggers de captura e liberação usam `pg_try_advisory_xact_lock` e levantam `PATIENT_CREDIT_RETRY` em contenção para evitar inversão de locks com `appointments`; `PaymentService` e `SchedulingService` executam retentativa limitada nesses casos.
- A migration e a aplicação ainda não foram publicadas no Supabase hospedado (dependem de aprovação e entrega em PR, sem Preview). O replay PostgreSQL descartável (`replay.py`) e os testes unitários locais cobrem os fluxos, faltando apenas QA/CI no GitHub após abertura da PR.

Atualizado em 22/12/2026. Este arquivo registra o estado conferido nesta data; o [documento anterior à atualização](https://github.com/leandrosilveiradepaula/crm-platform/blob/64a075f7138b3f8d536b8595d678031057b57ede/docs/codex/CURRENT_TASK.md) permanece no histórico Git. Informações de ambiente e filas podem mudar.

## Estado confirmado

- `main`: merge da PR #94 em `64a075f7138b3f8d536b8595d678031057b57ede`. O deployment correspondente de produção está `READY`; a resposta pública do endereço principal chegou à tela de login. Isso não comprova as jornadas autenticadas no site.
- PR #93: integrada no commit `e3ed130f1b60979a7bc571bf6900bb2f4c44fa7b`. As migrations `20270112000000`, `20270113000000` e `20270114000000` estão registradas no Supabase hospedado do CRM. A tabela de tentativas manuais tem RLS e nega leitura a `anon` e `authenticated`; as três novas funções de envio manual são executáveis pelo serviço, não por esses papéis.
- PR #94: integrada. Informa ao usuário com permissão financeira se uma cobrança foi refeita, precisa de revisão ou não pôde ser conferida após alteração de atendimento. CI geral e QA autenticado da PR passaram no SHA `69ce403`; o CI de `main` passou no merge. O workflow separado de aceite autenticado foi ignorado.
- Agenda: cartões abrem detalhes. Na fonte Clínica Total, agendar, remarcar, cancelar e presença continuam somente leitura; a agenda CRM usa suas permissões e horários. A troca de fonte não importa agendamentos. “Winnicott” pode ser o nome da filial retornado como unidade; não presumir unidade física.

## Próximas pendências

1. **Cobrança de teste no site:** aguardam definição do proprietário o marco inicial, a chave Pix de teste, o nome/cidade do recebedor e um paciente de teste com plano. Não cadastrar valores fictícios em configuração compartilhada nem enviar mensagens reais sem esses dados. Em leitura agregada recente havia três planos ativos, nenhum vínculo de paciente, nenhuma cobrança e nenhum registro de configuração `payment_policy`. Confirmar de novo antes de configurar.
2. **Validação visual autenticada:** verificar no site o aviso de cobrança após cancelar/remarcar, os estados de cobrança e o fluxo Pix com dados de teste quando disponíveis. O acesso automatizado ao navegador estava indisponível na última tentativa; QA em ambiente descartável não comprova operação real nem aceite visual.
3. **Financeiro:** definir e implementar tratamento auditado para pagamento parcial e estorno e avaliar integração bancária. Pix bancário que precisa ser substituído exige ação da equipe; o sistema não confirma pagamento por comprovante ou abertura de link.
4. **Fonte e integrações:** não alterar integração do Clínica Total sem pedido explícito. A escrita na agenda externa e o funcionamento real do WhatsApp oficial não foram validados neste bloco.
5. **Higiene de PRs antigas:** ver análise abaixo. Não fechar nem integrar automaticamente.

### Pendências anteriores a conferir

O documento anterior registrou os itens abaixo; eles não foram revalidados na revisão das PRs e não devem ser considerados resolvidos apenas por não aparecerem nos blocos recentes:

- Aplicação automática de créditos (A2): a decisão de crédito/devolução é registrada, mas não há baixa ou compensação automática. Antes de implementar, definir utilização parcial, ordem, vínculo com cobranças e pagamentos antigos e tratamento de devoluções. Histórico e expiração dos avisos de remarcação e apresentação do motivo da clínica ao Financeiro também seguem para conferência.
- OFX: a conciliação persistida substituiu a versão só no navegador. A referência importada pode conter nome do pagador; a decisão de privacidade e retenção permanece pendente. Os itens R1/R2 anotados anteriormente não foram identificados com detalhe suficiente; localizar suas evidências antes de considerá-los corrigidos.
- Proteção de senhas vazadas, dependência `xlsx`, índices de chaves estrangeiras e políticas lentas; estoque simulado herdado.
- Decisões e compatibilidade das versões de migration reservadas `20270103` (privacidade de IA clínica) e `20270104` (recibo/lembrete), antes de qualquer uso.

## Revisão das PRs abertas em 22/12/2026

| PR | Evidência e avaliação | Próximo passo recomendado |
|---|---|---|
| [#85](https://github.com/leandrosilveiradepaula/crm-platform/pull/85) | Conflitante; limita a autorização de cobrança por WhatsApp ao plano mensal, enquanto a regra aprovada e o `main` a permitem para qualquer plano. O tipo `monthly` da PR também antecede o modelo periódico atual. | Não integrar; propor encerramento como superada. |
| [#89](https://github.com/leandrosilveiradepaula/crm-platform/pull/89) | Rascunho documental sem conflitos; avaliação clínica com capturas de administrador/gestor, agenda desligada e filas financeiras vazias. Os testes históricos da PR passaram; é um retrato anterior às mudanças posteriores. Em código, a navegação clínica de gestão segue sem entrada financeira, enquanto o perfil financeiro tem menu próprio; não houve nova confirmação visual. | Manter como referência histórica; atualizar os achados antes de integrá-lo. |
| [#27](https://github.com/leandrosilveiradepaula/crm-platform/pull/27) | Altera somente seed de demonstração; no `main`, `n2` segue confirmado e `p19` não existe. Não houve reexecução com o modelo atual. Os checks verdes são de 03/12. | Revalidar o seed em ambiente descartável se houver necessidade de demonstração; caso contrário, propor encerramento. |
| [#7](https://github.com/leandrosilveiradepaula/crm-platform/pull/7) | Conflitante; propõe cron horário e configuração antiga do Vercel. O `main` tem três crons diários, e o histórico de plano/custo da PR não foi confirmado. | Não integrar como está; revisar separadamente necessidade, capacidade e custo antes de qualquer alteração do agendador. |
| [#3](https://github.com/leandrosilveiradepaula/crm-platform/pull/3) | Rascunho conflitante para QA hospedado não executado, com `main` sem deploy automático e Preview; o fluxo atual usa QA local descartável. | Não integrar como está; reavaliar somente se for desejado um staging próprio, com isolamento e custo definidos. |

## Restrições e referências

- Preservar permissões, isolamento, dados e cálculos financeiros. Envio de cobrança exige autorização registrada para o telefone atual; confirmação de pagamento exige conferência bancária.
- Não criar Preview por preferência atual. Não usar banco hospedado para fixtures ou jornadas de teste; usar infraestrutura descartável e dados sintéticos.
- A [revisão financeira](../verticals/BILLING_REVIEW.md) descreve regras e limitações. O histórico anterior a 16/12 está em [CURRENT_TASK histórico](../history/2026-12-16-CURRENT_TASK.md).
