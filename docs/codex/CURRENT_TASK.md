# Tarefa atual

## Validação de planos com Pix de teste — adiada

O proprietário informou que ainda não há data para o marco de início, dados Pix de teste nem paciente de teste definidos. Retomar a configuração e a validação no site quando esses dados estiverem disponíveis; não enviar mensagens reais. Os três planos cadastrados foram conferidos e reproduzidos com dados sintéticos em PostgreSQL descartável. A verificação não substitui a jornada autenticada no site.

## Planos e cobranças — correções em andamento (22/12/2026)

Na branch `codex/payment-billing-followups`, a migration `20270113000000` mantém no ciclo mensal legado o vencimento do mês da emissão automática atrasada, sem alterar a prévia manual. Para plano de uma consulta, uma consulta cancelada e já incluída em cobrança anterior continua selecionável manualmente, mas não inicia nova emissão automática. O teste de WhatsApp cobre autorização vinculada ao número no rascunho de código bancário; não realiza envio real.

O rascunho `wa.me` de cobrança sem solicitação bancária registra uma tentativa pendente antes de liberar o link; a equipe pode confirmar o envio ou registrar que não enviou após conferir a conversa. A solicitação bancária também permite registrar tentativa não enviada e exige revisão antes de repetir. Abrir o link não confirma entrega nem pagamento. As alterações deste bloco ainda exigem revisão, CI e merge humano; as migrations não foram aplicadas no banco hospedado.

PRs #88, #91 e #92 estão integradas. A #92 teve CI geral e QA autenticado local aprovados no commit `df331ef`; o workflow separado de aceite foi ignorado.

## Bloco visual clínico 5 — em validação (21/12/2026)

Dev: codex. História: `_bmad-output/backlog/story-clinical-block5-cards.md`. Por decisão do proprietário, os cartões abrem detalhes e ações disponíveis. A implementação local inclui cartões expansíveis, estados de Conversas, filtros móveis da Jornada, indicação da navegação por dias e ajustes em Minha agenda. A leitura do Clínica Total continua sem ações de escrita.

Continuação integrada: vagas retornadas pela agenda externa aparecem mesmo em dia fechado localmente; Minha agenda mantém o dia visível e resume serviço, modalidade e unidade; Conversas permite recuperar uma leitura com erro ou limpar filtros; filtros rápidos da Jornada passam a rolar no celular. Sem nova Preview por preferência do proprietário.

O commit anterior `1f089a7` passou no CI geral e no QA autenticado com infraestrutura descartável. A revisão independente anterior foi feita em sessão Codex separada; o revisor Claude estava indisponível. O teste permanente de navegação passou após a correção e falhou na base anterior. Essas evidências não certificam alterações posteriores.

## Bloco visual clínico 4 — Hoje e Configurações (21/12/2026)

No branch `codex/clinical-block4-settings-today`, a prévia de amanhã e a lista de hoje mostram no máximo cinco horários cada, mantendo o total, o resumo do recorte e o acesso à Agenda completa. A lista de hoje prioriza os próximos horários e, quando todos já passaram, mostra os cinco mais recentes. Configurações mantém os subtópicos da Agenda e atalhos contextuais.

`npm test -- --run test/clinic-agenda-followups.test.ts` (13 testes), `npm run build` e `git diff --check` passaram. Commit da compactação: `bdfc950ddec649658ffc684bf9022bd35348ddbd`. Preview publicada e READY: https://crm-platform-cgz9q6p23-leandros-projects-102e32ab.vercel.app. A revisão autenticada no navegador não foi repetida: a configuração Vercel compartilha Supabase, e os testes de navegador do repositório exigem infraestrutura descartável com dados sintéticos.

Resumo atualizado em 20/12/2026. O texto anterior, com as evidências de cada item, está em `docs/history/2026-12-16-CURRENT_TASK.md`.

## Bloco visual clínico concluído — termos da Jornada

Na branch `codex/clinical-journey-source-labels`, o Bloco 1 do plano UX mapeia o marcador legado `Kommo` para “Origem importada” apenas na apresentação clínica (Jornada em quadro/lista, ficha, filtros e relatórios). As comparações de filtro e os valores armazenados não mudam. Textos visíveis de “leads” no resumo e na busca clínica passaram a usar “pessoas”; o espaço comercial mantém seus rótulos. Não houve alteração de dados, migration, deploy ou teste automatizado.

## Bloco em andamento: consulta paga na agenda com cobrança aberta (PR #88)

A migration `20270112000000` substitui a cobrança aberta quando uma consulta é marcada como paga; o aplicativo refaz as demais e o código antigo continua pagável. Pedido ao banco sem código é cancelado quando o saldo muda; cobrança com código do banco não é refeita sozinha e exige ação da equipe. O agendamento não sobrescreve uma consulta já paga. Aplicar a migration logo após o merge.

## Último bloco: planos de pagamento, entregas 1 a 3, publicado

- **#86 e #87 no `main`** (20/12/2026, commits `9d13556` e `a3e77e8`). Site publicado pela Vercel.
- **Banco hospedado:** `20270110000000` e `20270111000000` aplicadas pelo conector e conferidas (29 funções iguais aos arquivos, RLS nas 3 tabelas novas, sem acesso de `anon`/`authenticated`). A #87 não tem migration. Na conferência: 0 ativações, 0 planos, 0 cobranças.
- **Regra** (19/12/2026, `desenho-planos-de-pagamento.md`): todo plano cadastrado gera cobrança e nenhum é especial. A PR #85 segue a lógica antiga; não fazer merge.
- **Confirmado pelo proprietário (20/12/2026):** o envio manual de cobrança por WhatsApp também exige a autorização registrada na ficha para o telefone atual.
- **Defeito corrigido na #88:** marcar uma consulta como paga na agenda deixa a cobrança aberta travada; ela não é enviada nem confirmada em dobro, mas não pode ser refeita e prende as outras consultas.
- **Menores das revisões, não corrigidos:** antes da ativação, mensal automática emitida com atraso vence no mês seguinte; em plano "só aquela consulta", consulta desmarcada volta na próxima emissão automática (desligada); o rascunho `wa.me` sem código do banco não deixa registro e permite repetir o envio; falta teste do código do banco com a autorização.
- **Limites:** cobrança por código do banco não é refeita sozinha; refazer após cancelamento não mostra aviso na tela.
- **Não verificado:** telas em navegador real no site publicado, envio por provedor real, celular, tema escuro e aceite visual.

## Estado em 18/12/2026

Resumo conferido contra o GitHub nesta data.

- **No `main`:** #76 (OFX, migration `20270102`), #66, #67 e #68 (migrations `20270105` a `20270107`), #77 (regra de consulta cobrável A1, migration `20270108`), #79 e #80 (time de agentes enxuto, regra de reserva por limite de uso, Codex em `gpt-6.1-terra`).
- **Banco hospedado (`crm-homologacao`):** em 18/12/2026, a pedido do proprietário, foram aplicadas pelo conector as migrations `20270102`, `20270105`, `20270106`, `20270107` e `20270108`, na ordem, com leitura de conferência (RLS ativo, execução negada a `anon`/`authenticated`, `appointments` sem linhas). O histórico foi renomeado para as versões dos arquivos. `20270103` e `20270104` seguem reservadas e não aplicadas. Alerta herdado: proteção de senhas vazadas desligada (só o proprietário liga).
- **Abertas:** #88, #85 (superada pela #86) e as antigas #27, #7 e #3.
- **Pendências do A1:** o banco aceita administrador e Financeiro para crédito/devolução; a tela só mostra ao administrador (decisão: somente administrador). Aviso de remarcação sem expiração automática nem tela de histórico; motivo da clínica sem lista no Financeiro. A2 (aplicar crédito automaticamente) não iniciado.
- **Reservadas:** `20270103` (privacidade de IA clínica, precisa de aceite do proprietário) e `20270104` (recibo/lembrete).
- **OFX:** decisão de LGPD sobre o nome do pagador em `bank_reference` pendente; menores R1 e R2 para uma PR futura.
- **Épico `epic-politicas-de-pagamento`** (em `_bmad-output/`): 3 histórias aprovadas e decisões de produto fechadas. Telas das histórias 1 e 2 aprovadas em 18/12/2026 (`ux-epic-telas-politicas-e-cobranca/`). Falta o desenho técnico (Winston). A história 1 não depende de outra; a história 2 espera a 1 e o A2.
- **Revisão diária automática:** pausada em 17/12/2026 por custo.

## Regras de cobrança confirmadas pelo proprietário

- Cobrar consultas realizadas e ainda em aberto; as anteriores ao marco de adoção da agenda CRM são cobradas manualmente.
- Vencimento individual, dia 5 por padrão; em mês curto, vence no último dia.
- Convênio: o Pix do paciente inclui o valor por sessão do serviço/plano somente se a coparticipação do plano estiver ligada (desligada por padrão). É o mesmo valor que a clínica recebe do convênio.
- Uma consulta nunca fica em duas cobranças ativas; o paciente pode ter mais de uma aberta. Reenvio reutiliza o código.

## Pendências

- **Do proprietário (20/12/2026, adiado):** testar no site os planos de pagamento: data de início e Pix de teste, ativar planos, criar plano "após cada consulta", vincular a um paciente de teste, marcar presença e gerar a cobrança em Cobranças; depois um plano periódico. A ativação não pode ser desfeita pela tela.
- Definir o marco de início da cobrança e cadastrar os dados Pix reais (ambos vazios; emissão e envio automáticos desligados).
- Confirmar se a migration `20261231000000` (envio Pix por WhatsApp) está aplicada no Supabase real: não há registro.
- Integração Bradesco; política e fluxo auditado de pagamento parcial, estorno e invalidação de Pix estático.
- QA autenticado após a emissão Pix e revisão visual humana das telas (P1 a P3).
- Clínica: integração de escrita com o Clínica Total e WhatsApp oficial (ver `docs/verticals/`).
- Stock check simulado herdado.

## Não autorizado

Escrita no CRM Infodive, novo projeto hospedado ou custo, deploy de produção, merge automático, integrações ou mensagens reais, dados reais de clientes. Exceções vigentes: ver `CLAUDE.md`.

## Bloco visual clínico — agente e escopos da Agenda

Implementação local na branch `codex/clinical-agent-agenda-states`: configuração do WhatsApp, inclusive estado de consulta indisponível, e prontidão do assistente aparecem separadas; os totais semanais/mensais são identificados e chips explicam período, filtros e independência de “Mostrar”. Quando a leitura falha, totais/chips são indisponíveis em vez de zero. Cálculos existentes preservados. Verificado por inspeção de fontes e `git diff --check`; sem navegador autenticado descartável, QA visual ou confirmação de perfis.
