# Estudo: acesso aos dados dos pacientes

Estudo feito com o fluxo `bmad-deep-recon` (modo código), em 23/12/2026, sobre o commit `1ba54a1` do `main`. Conduzido por um único agente, sem subagentes verificadores: o isolamento de pesquisa do método não valeu e as citações não passaram por segunda conferência. O estudo só descreve o que o código faz; o plano está em seção separada e depende de decisões do proprietário.

Na vertical da clínica, o paciente é guardado na tabela `leads` (o nome técnico vem do CRM original; na clínica ela guarda pacientes, e a Jornada do paciente é o funil sobre ela). Não existe tabela nem tela própria de ficha do paciente. As telas da clínica chamam os perfis de Administrador, Gerente, Financeiro, Recepção, Terapeuta e Consulta (`src/config/team-roles.ts:21-33`); no banco, Recepção é `vendedor` e Consulta é `support`.

## 1. Como o acesso funciona hoje

1. **Perfis.** Administrador, Gerente, Recepção, Consulta, Terapeuta e Financeiro (`src/lib/permission-matrix.ts:9-37`). O Terapeuta não tem permissão alguma e só abre "Minha agenda", com os pacientes do dia dele (`permission-matrix.ts:32-35`, `src/config/team-roles.ts:30-31`); o Financeiro só abre as páginas financeiras (`src/lib/auth-server.ts:56`).
2. **Lista de pacientes.** `getLeads` exige apenas sessão ativa (`src/app/(dashboard)/leads/actions.ts:80-83`) e devolve todas as colunas de todos os leads da organização (`src/services/LeadService.ts:42-52`). Não há filtro por perfil nem por profissional. Recepção e Consulta veem todos os pacientes da clínica, o que é esperado para a recepção, mas não há distinção de campos.
3. **Ficha.** O painel `LeadDrawer` tem as abas Histórico, Tarefas e Notas, além de dados de contato, origem, pagamento e a seção de privacidade (`src/components/leads/LeadDrawer.tsx:322-330`). Não há aba de agenda, financeiro nem conversas; há só o link "Ver conversa" (`LeadDrawer.tsx:199-202`).
4. **Anotações de atendimento (dado de saúde).** Têm a regra mais fina: administradores, usuários marcados e o próprio profissional vinculado; leitura e áudio ficam na auditoria (`docs/verticals/SESSION_NOTES.md`, seção "Quem lê").
5. **Conversas.** Ficam na central `/atendimento`; a ficha só leva até lá.
6. **Financeiro.** As telas financeiras são por consulta ou cobrança e não têm visão por paciente. Até a mudança desta PR, não havia como ver tudo que um paciente pagou ou recebeu de volta.

## 2. Pedidos do titular (LGPD)

- **Exportação** (`leads.data_export`): leads, histórico, tarefas, agendamentos, horários fixos, lista de espera, conversas, mensagens, mensagens da equipe e anotações; também preferência de vencimento e histórico de preço (`leads/actions.ts:144-161`, `LeadService.ts:413-484`). Passa por auditoria de tentativa antes de ler (`src/lib/admin-audit.ts:60-75`).
- **Lacuna:** a exportação não inclui cobranças Pix, créditos, devoluções, pagamentos parciais nem a política de pagamento do paciente.
- **Exclusão** (`leads.data_erase`): apaga mensagens, conversas, tarefas, agendamentos, horários fixos e lista de espera, e por último o lead (`LeadService.ts:486-515`).
- **Risco:** a exclusão não é transacional. Se o paciente tem cobrança (`monthly_billing_charges`, chave estrangeira `ON DELETE RESTRICT`: `supabase/migrations/20261227000000_platform_monthly_pix_charges.sql:28-29`), a última etapa falha com mensagem genérica (`LeadService.ts:512-514`) depois de conversas, tarefas e agendamentos já terem sido apagados.
- **Decisão pendente:** o que fazer com registros financeiros na exclusão. A obrigação de guardar documentos fiscais e contábeis pode conflitar com o apagamento; a regra precisa de orientação contábil ou jurídica, que este estudo não cobre.

## 3. Lacunas

| # | Lacuna | Efeito |
|---|---|---|
| L1 | Recepção e Consulta listam todos os pacientes com todas as colunas, sem separar o que cada perfil precisa | Dado pessoal exposto além do necessário |
| L2 | Leitura da ficha não fica na auditoria (só exportação, exclusão e anotações) | Não há como saber quem consultou um paciente |
| L3 | Sem tela única do paciente (agenda, financeiro, conversas, anotações) | A equipe junta a informação à mão em várias telas |
| L4 | Exportação sem dados financeiros | Pedido do titular entregue incompleto |
| L5 | Exclusão não transacional e sem regra para dados financeiros | Exclusão pela metade, com apagamento parcial |
| L6 | Sem busca por CPF ou telefone com controle de acesso | A localização do paciente depende da lista completa |
| L7 | O Terapeuta vê os pacientes do dia na agenda e as próprias anotações, mas não o histórico dos pacientes que atende | Sem consulta ao histórico do próprio paciente |
| L8 | Dados do Clínica Total (prontuário oficial) ficam fora do CRM | Integração congelada por decisão do proprietário |

## 4. Plano em fases

**Fase 0 — decisões do proprietário (nada é codificado antes).**
1. Quem vê qual parte: contato, agenda, financeiro, conversas, anotações, por perfil (inclui o terapeuta ver os seus pacientes).
2. Regra para dados financeiros na exclusão LGPD (apagar, anonimizar ou reter por prazo legal).
3. Se Recepção e Consulta continuam vendo todos os pacientes e todos os campos, ou se o contato, o financeiro e as anotações passam a ter visões separadas.

**Fase 1 — fechar riscos (L4, L5, L2).**
- Exclusão em uma única função de banco, em transação, que recusa antes de apagar qualquer coisa quando a regra financeira impede.
- Exportação com dados financeiros (cobranças, créditos, devoluções, parciais, política).
- Auditoria de leitura da ficha, do mesmo tipo da das anotações.

**Fase 2 — ficha única do paciente (L3).**
- Uma página por paciente com seções: Resumo, Agenda, Financeiro (usa o extrato por paciente desta PR), Conversas, Anotações. Cada seção respeita a permissão definida na Fase 0.

**Fase 3 — acesso mínimo (L1, L6, L7).**
- Lista com campos conforme o perfil; busca por nome, telefone e CPF com limite e auditoria; visão do terapeuta limitada aos próprios pacientes.

**Fase 4 — dados do Clínica Total (L8).**
- Só depois de você liberar a integração. Leitura de prontuário e agenda oficiais, sem escrita.

## 5. O que esta PR já entrega

Pela fase 2, a visão financeira por paciente: a tela **Recebimentos** (`/financeiro/recebimentos`) filtra por período e por paciente, mostra pagamentos e devoluções e exporta CSV para a contabilidade.

## 6. Decisões do proprietário e o que foi implementado (23/12/2026)

Decisões: (1) na exclusão LGPD os dados de consultas e os registros financeiros são mantidos e o restante é anonimizado; (2) a Recepção e o perfil Consulta veem só o necessário para agendar (nome, telefone e agenda), e pagamento e histórico ficam para Gerente, Financeiro e Administrador; (3) o Terapeuta deve ver o histórico dos próprios pacientes; (4) a ficha única tem Resumo e contato, Agenda, Financeiro, e Conversas e anotações.

Implementado:
- **Exclusão LGPD** (`erase_patient_data`, migration `20270119000000`): em uma transação; apaga conversas, mensagens da equipe, tarefas, histórico, pesquisas e listas de espera; limpa o telefone de autorização de cobrança e as observações livres das consultas; anonimiza o cadastro (nome, contato, endereço, observações). Consultas, cobranças, créditos, devoluções e pagamentos permanecem. Pode ser repetida. As anotações de atendimento e os áudios são mantidos, ligados ao cadastro anonimizado.
- **Exportação LGPD** inclui cobranças, créditos, parciais, devoluções e a política de pagamento.
- **Leitura da ficha** (Agenda e Financeiro) fica na auditoria (`clinical.patient.view`); sem o registro de auditoria nada é mostrado.
- **Ficha:** abas Agenda (todos) e Financeiro (Administrador e Gerente), além das já existentes. Recepção e Consulta não veem Histórico, Notas, política de pagamento nem pesquisas, e a lista deles não traz pagamento, endereço nem notas (o servidor remove esses campos).
- **Terapeuta:** em "Minha agenda", o botão "Histórico do paciente" mostra as consultas passadas com os profissionais dele e as próprias anotações; recusa paciente que não é seu e grava `clinical.patient.view`.
- **CPF:** campo opcional no cadastro do paciente (guardado em `leads.cnpj`, que só quem tem `billing:view` lê) e busca por CPF na barra de busca.
