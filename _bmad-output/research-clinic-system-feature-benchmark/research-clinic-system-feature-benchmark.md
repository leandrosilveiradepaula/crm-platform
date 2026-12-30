---
title: 'Pesquisa competitiva: funcionalidades e melhorias para o CRM da clínica'
type: 'competitive'
topic: 'clinic system feature benchmark'
decision: 'Which features and improvements to build next in the clinic variant of the CRM'
source: 'native run: harness web search and page reader'
status: complete
preset: 'deep'
validation: 'normal'
created: '2026-12-30'
updated: '2026-12-30'
---

# Pesquisa competitiva: funcionalidades e melhorias para o CRM da clínica

**Decisão que a pesquisa serve:** o que construir a seguir no sistema da clínica.

## Resumo executivo

O sistema já reúne o que não vi junto nas páginas dos concorrentes: assistente no WhatsApp, jornada do paciente, conferência do Pix pelo extrato, repasse com glosa e alertas. O que falta está em três pontos, nesta ordem:

1. **Riscos a fechar antes de atender paciente real.** Mensagens de quem usa nome de usuário no WhatsApp seriam descartadas sem aviso. O banco está no plano gratuito, sem backup automático. A transcrição das anotações envia nomes de pacientes à OpenAI. O aviso de limite de sessões pode levar a cobrar particular algo que o plano é obrigado a cobrir. Não há registro da autorização escrita para atender menor.
2. **O que impede trocar o Clínica Total.** Prontuário digitado com anamnese e anexos, documentos para o paciente (declaração, atestado) e, conforme o regime da empresa, nota fiscal de serviço.
3. **Ganhos pequenos e rápidos.** Lembrete que informa a regra de falta, oferta automática da vaga à lista de espera, link de teleconsulta, contador de mensagens do WhatsApp e verificação em duas etapas.

**Principal ressalva:** os concorrentes não foram testados por dentro. O que eles "têm" é o que as próprias páginas afirmam. Não houve revisor independente.

## 1. Comparação com o Clínica Total (o sistema a substituir)

O fabricante anuncia: agenda com agendamento on-line e confirmação por WhatsApp, modelos de anamnese, anexos, receita digital (Memed), atestados, assinatura digital, transcrição por IA para o prontuário, teleconsulta, painel de chamada, campanhas, pesquisa de satisfação, NFS-e, boletos e Pix com baixa automática, pacotes de sessões, repasses, auditoria e backup diário [1][2][3]. Ele não gera guias TISS [3]. Preço publicado: R$ 119,90 ou R$ 219,90 por mês com duas agendas simultâneas, mais um valor por agenda extra [2].

| Recurso | Clínica Total | Nosso CRM (conferido no código) |
|---|---|---|
| Prontuário: anamnese, anexos, evolução digitada | Sim | Não. Só anotações por áudio e encaminhamentos |
| Atestado, receita | Sim | Não |
| Assinatura digital | Sim | Não |
| NFS-e | Sim (opcional) | Não |
| Agendamento on-line | Sim | Pelo assistente (WhatsApp e chat do site); sem página de horários |
| Teleconsulta | Sim (no plano) | Só a marca "online"; sem link |
| Pacotes de sessões | Sim | Não (há planos de pagamento e créditos) |
| Painel de chamada | Sim | Não (há painel do dono na TV) |
| Guias TISS | Não | Não (malote em planilha) |

Não achei nas páginas lidas se o Clínica Total exporta o prontuário. Sem isso, a troca não está planejada.

## 2. Prontuário, documentos e consentimento

- A Resolução CFP 13/2022 exige contrato (verbal ou escrito) com a pessoa atendida, informando direitos, objetivos, honorários, frequência, modalidade e o registro do serviço (art. 3). Para criança e adolescente, exige **autorização escrita** de um responsável antes do início (art. 12). Gravar a sessão exige consentimento escrito (art. 11) [4].
- O guia de IA do CFP (dezembro de 2025) diz que IA para gravar e transcrever atendimento pede consentimento informado. Sobre inserir dados de pacientes, diz: evite; se necessário, anonimize, não insira nomes, use contrato de confidencialidade e registre o consentimento. O mesmo guia libera IA sem restrição em tarefas administrativas, como agendamento e lembretes [5].
- **No código:** a transcrição envia até 30 nomes de pacientes do profissional à OpenAI como dica de grafia (`SessionNoteService.ts:188`, `TranscriptionService.ts:25`).
- A guarda mínima do registro é de 5 anos [6]. Há fontes que aplicam 20 anos a estabelecimentos de saúde (Lei 13.787/2018); as fontes divergem, é pergunta para o jurídico.
- Concorrentes para psicólogos anunciam termo ou contrato assinado pelo celular [7][8], anamnese preenchida pelo paciente antes da consulta [8] e escalas como PHQ-9 e GAD-7 com histórico [9].

## 3. Agenda e faltas

- Lembrete por mensagem melhora o comparecimento frente a nenhum lembrete: 67,8% contra 78,6%, com evidência baixa a moderada [10]. Já temos o lembrete, mas o envio automático de hora em hora não roda no plano atual da hospedagem [11]; hoje depende do botão em Hoje.
- Informar o custo da falta no texto do lembrete reduziu faltas de 11,1% para 8,4% em ambulatórios hospitalares na Inglaterra [12]. Não é estudo de psicoterapia. Nosso texto não menciona a regra (`src/config/scheduling.ts:1178`).
- SimplePractice passou a oferecer sozinho a vaga cancelada à lista de espera [13]; o Jane também [14]. O nosso cria uma tarefa para a equipe com o primeiro da fila.
- Concorrentes brasileiros anunciam sala de vídeo própria ou link [9][15] e sincronização com o Google Agenda [8][16].

## 4. Paciente e família

- É comum o paciente agendar por um link, preencher formulário antes da consulta, assinar termo, ver documentos e pagar [8][14]. Portal ou app do paciente aparece em parte dos concorrentes [8][9].
- Temos o essencial pelo WhatsApp (agendar, confirmar, cancelar, receber cobrança e extrato). Um portal completo não é prioridade; uma página com link único para formulário, termo e documentos cobre a maior parte.

## 5. WhatsApp e IA

- **Nome de usuário.** Quem adota nome de usuário pode chegar sem telefone no webhook se não houve contato nos últimos 30 dias e não está na agenda de contatos da Meta. A identificação passa a vir no campo `user_id` (BSUID). Dá para responder por ele e pedir o telefone com um botão oficial [17]. A liberação é gradual ao longo de 2026, sem data confirmada para o Brasil [17].
- **No código:** `src/config/whatsapp.ts:151-153` ignora toda mensagem sem `from`. O primeiro contato vindo de anúncio é justamente o caso sem contato anterior.
- **Cobrança da Meta.** Desde 01/10/2026 as respostas dentro da janela de 24 h são cobradas depois de 1.000 por mês por número; sem forma de pagamento cadastrada, as que passam disso não são entregues. Janelas abertas por anúncio de clique para o WhatsApp não são cobradas [18].
- A restrição a "provedores de IA" não muda a cobrança de quem usa IA só para atender os próprios pacientes [19].
- O canal Evolution (não oficial), presente no código, tem risco de bloqueio do número segundo fornecedores do mercado [20]; não confirmei em texto da Meta.

## 6. Gestão, equipe e convênio

- **Limite de sessões.** Desde agosto de 2022 os planos regulamentados com cobertura ambulatorial não podem limitar sessões de psicologia, fonoaudiologia, terapia ocupacional e fisioterapia [21]. O sistema avisa "limite do mês atingido" e a sessão extra vira particular. Convém conferir com o convênio antes de cobrar e marcar no cadastro do plano se o limite se aplica.
- Medir resultado do tratamento com escalas tem evidência de efeito modesto, concentrado em quem não está melhorando; vale como opção, não como prioridade [22].
- TISS em XML aparece em parte dos concorrentes [15], mas depende do que cada operadora aceita. Segue esperando exemplos reais.
- Reclamações públicas sobre concorrentes falam de instabilidade, suporte lento e dificuldade para cancelar [23][24]. Lição: confiabilidade e exportação dos dados contam.

## 7. Segurança, infraestrutura e fiscal

- **Banco no plano gratuito** (conferido pelo conector, 30/12/2026): sem backup automático e com pausa após uma semana sem uso [25]. O plano Pro parte de US$ 25 por mês, com 7 dias de backup [25]. O backup do banco não inclui os arquivos (encaminhamentos, áudios, comprovantes) [26].
- **Hospedagem gratuita:** os termos da Vercel limitam o plano Hobby a uso pessoal ou não comercial [27], e ele só roda tarefas agendadas uma vez por dia [11].
- **Verificação em duas etapas:** o Supabase Auth oferece código por aplicativo; o sistema precisa exigir [28]. Hoje só há troca de senha.
- Enviar dados a IA no exterior é transferência internacional de dados (Resolução CD/ANPD 19/2024) [29]. Pedir ao jurídico os contratos e o texto do aviso de privacidade.
- **NFS-e:** microempresa e empresa de pequeno porte do Simples usam o padrão nacional desde 01/11/2026; para eles, IBS e CBS entram na nota a partir de 01/01/2027 [30][31]. Psicologia tem redução de 60% no regime regular [31]. Não apurei datas para Lucro Presumido nem a API de emissão.
- **DMED:** o programa de 2027 foi publicado; a obrigação segue [32].

## Cruzando as frentes

- **Um módulo de termos e consentimentos** resolve de uma vez: contrato do paciente, autorização de menor, consentimento para IA e gravação.
- **Sair do plano gratuito da Vercel** resolve três coisas: uso comercial, lembrete automático de hora em hora e escalonamento de alertas sem disparo externo.
- **A IA administrativa está liberada** pelo guia do CFP. O ponto sensível é a anotação clínica, não o assistente de recepção.
- **Trocar o Clínica Total** depende de prontuário, documentos, nota fiscal e migração dos dados. Nenhum deles sozinho basta.

## Contra-argumento

Há sistemas prontos para psicólogos com prontuário e agendamento, alguns com assinatura, a partir de R$ 60 a R$ 220 por mês para equipes pequenas [2][16][33]. Construir o prontuário só compensa porque o CRM junta o que eles não anunciam juntos: assistente com jornada do paciente, conferência por extrato e repasse com glosa. Se o prazo apertar, manter o Clínica Total como prontuário por mais tempo é a alternativa.

## Recomendações

Tamanho relativo: P pequeno, M médio, G grande.

### Antes de atender paciente real

| # | O quê | Tam. | Base |
|---|---|---|---|
| 1 | Aceitar contato sem telefone (guardar BSUID, responder por ele, pedir o número) | M | Alta [17] + código |
| 2 | Backup: Supabase Pro e cópia dos arquivos; Vercel Pro (decisão de custo sua) | P | Alta [25][27] |
| 3 | Parar de enviar nomes de pacientes na transcrição | P | Alta [5] + código |
| 4 | Revisar o aviso de limite de sessões do convênio | P | Média [21] |
| 5 | Termos e consentimentos, com autorização de menor | M | Alta [4][5] |
| 6 | Verificação em duas etapas para a equipe | P | Média [28] |

### Para substituir o Clínica Total

| # | O quê | Tam. | Base |
|---|---|---|---|
| 7 | Declaração de comparecimento e atestado em PDF, a partir da consulta | P | Média [1] |
| 8 | Prontuário: evolução digitada, anamnese por modelo, anexos, objetivos; guarda e exportação | G | Alta [1][3] |
| 9 | Migração do histórico do Clínica Total | ? | Falta saber se ele exporta |
| 10 | NFS-e, se a clínica emitir por sistema | M–G | Média [30][31] |
| 11 | Receita digital (Memed ou fora do CRM), se houver psiquiatra | M | Média [1] |

### Ganhos rápidos

| # | O quê | Tam. | Base |
|---|---|---|---|
| 12 | Regra de falta e cancelamento no lembrete | P | Média [12] |
| 13 | Oferecer a vaga à lista de espera pelo WhatsApp, com um toque | P | Média [13][14] |
| 14 | Link de vídeo por profissional no lembrete | P | Média [9][15] |
| 15 | Contador mensal de mensagens cobradas pela Meta | P | Alta [18] |

### Depois

Escalas enviadas ao paciente, página do paciente (formulário e documentos), Google Agenda, pacotes de sessões, TISS em XML. **Não recomendo agora:** app do paciente, IA conversando sobre o tratamento (o guia do CFP veda chatbot conduzindo psicoterapia [5]) e Pix Automático (exigiria integração bancária, fora do escopo atual).

## Perguntas em aberto

1. A proposta cita 15/01/2027 como marco. Ainda vale?
2. A clínica tem psiquiatra? Muda receita e prontuário.
3. Qual o regime tributário, e quem emite a nota hoje?
4. O Clínica Total exporta o prontuário e os pacientes?
5. Os convênios da clínica são regulamentados pela ANS e o limite cadastrado vem de onde?
6. Jurídico: prazo de guarda (5 ou 20 anos) e contratos de IA.

## Fontes

Acesso em 30/12/2026. "Fornecedor" indica página comercial do próprio produto.

| [n] | Sustenta | Fonte | Data | Confiança |
|---|---|---|---|---|
| [1] | Recursos do Clínica Total | Clínica Total, [clínicas médicas](https://clinicatotal.com.br/clinicas-medicas) e [clínicas de terapias](https://clinicatotal.com.br/clinicas-terapias) (fornecedor) | s/d | média |
| [2] | Planos e preços | [Clínica Total, planos](https://clinicatotal.com.br/planos) (fornecedor) | s/d | média |
| [3] | TISS, ICP-Brasil, NFS-e | [Clínica Total, blog](https://clinicatotal.com.br/blog/sistema-para-clinica-multidisciplinar) (fornecedor) | s/d | média |
| [4] | Contrato, menor, gravação | [Resolução CFP 13/2022, cópia ABMES](https://abmes.org.br/public/arquivos/legislacoes/Resolucao-CFP-013-2022-06-15.pdf) | 2022-06 | alta |
| [5] | IA na psicologia | [CFP, guia de IA](https://site.cfp.org.br/wp-content/uploads/2025/12/Cartilha_IA_A5-1.pdf) | 2025-12 | alta |
| [6] | Guarda mínima de 5 anos | [CRP-MT, prazo de guarda](https://crpmt.org.br/orientacao-tecnica/prazo-de-guarda-e-descarte-de-material) (lido pelo resumo da busca) | s/d | média |
| [7] | Termo assinado no celular | [Clínica Ágil](https://www.clinicaagil.com.br/site/melhor-sistema-para-psicologos/) (fornecedor) | s/d | média |
| [8] | Portal, formulário, contrato, Google | [Cuidaty](https://cuidaty.com/) (fornecedor) | s/d | média |
| [9] | App do paciente, escalas, vídeo | [PsiLuz](https://psiluz.com.br/) (fornecedor) | s/d | média |
| [10] | Lembrete por mensagem | [Cochrane CD007458](https://www.cochrane.org/CD007458) | 2013-12 | média |
| [11] | Agendador diário no plano gratuito | [Vercel, cron](https://vercel.com/docs/cron-jobs/usage-and-pricing) | s/d | alta |
| [12] | Custo da falta no lembrete | [Hallsworth et al., PLOS ONE](https://journals.plos.org/plosone/article?id=10.1371/journal.pone.0137306) | 2015-09 | média |
| [13] | Vaga cancelada para a espera | [SimplePractice, lançamento de outono](https://www.simplepractice.com/events/simplepractice-autumn-release-2026/) (fornecedor) | 2026-11 | média |
| [14] | Agendamento, formulários, espera | [Jane, online booking](https://jane.app/features/online-booking) (fornecedor) | s/d | média |
| [15] | Sala de vídeo, TISS | [Corpora](https://usecorpora.com.br/) e [Clínica Ágil](https://www.clinicaagil.com.br/site/) (fornecedores) | s/d | baixa |
| [16] | Preços e Google Agenda | [Psicotime, comparativo](https://www.psicotime.com/blog/software-para-psicologos-como-escolher-em-2026) (fornecedor) | 2026-08 | média |
| [17] | Nome de usuário e BSUID | [Meta, business-scoped user IDs](https://developers.facebook.com/documentation/business-messaging/whatsapp/business-scoped-user-ids) | 2026-11 | alta |
| [18] | Cobrança das respostas | [Meta, pricing](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing) | 2026-10 | alta |
| [19] | Regra para provedores de IA | [Meta, AI providers](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing/ai-providers) | 2026-12 | alta |
| [20] | Risco de canal não oficial | [WaSender, guia de banimento](https://wasender.dev/guides/whatsapp-api-ban-risk) (fornecedor) | s/d | baixa |
| [21] | Fim do limite de sessões | [ANS, notícia](https://www.gov.br/ans/pt-br/assuntos/noticias/periodo-eleitoral/ans-acaba-com-limites-de-cobertura-de-quatro-categorias-profissionais) | 2022-07 | média |
| [22] | Medir resultado com escalas | [HiBoop, guia](https://hiboop.com/insights/mbc-therapy-guide/) (fornecedor, lido pelo resumo da busca) | s/d | baixa |
| [23] | Reclamações: Feegow | [Reclame Aqui](https://www.reclameaqui.com.br/empresa/feegow/lista-reclamacoes/) | 2026-09 | baixa |
| [24] | Reclamações: PsicoManager | [Reclame Aqui](https://www.reclameaqui.com.br/empresa/psicomanager/lista-reclamacoes/) | 2026-09 | baixa |
| [25] | Planos do Supabase | [Supabase, pricing](https://supabase.com/pricing) | s/d | alta |
| [26] | Backup não inclui arquivos | [Supabase, database backups](https://supabase.com/docs/guides/platform/backups) | s/d | alta |
| [27] | Uso não comercial no Hobby | [Vercel, termos](https://vercel.com/legal/terms) | 2026-10 | alta |
| [28] | Verificação em duas etapas | [Supabase, MFA](https://supabase.com/docs/guides/auth/auth-mfa) | s/d | média |
| [29] | Transferência internacional | [Resolução CD/ANPD 19/2024, DOU](https://www.in.gov.br/en/web/dou/-/resolucao-cd/anpd-n-19-de-23-de-agosto-de-2024-580095396) (lido pelo resumo da busca) | 2024-08 | média |
| [30] | NFS-e nacional e datas | [Machado Meyer](https://www.machadomeyer.com.br/pt/inteligencia-juridica/publicacoes-ij/tributario-ij/reforma-tributaria-simples-nacional-incorpora-ibs-e-cbs-e-exige-nfs-e-nacional) | 2026-11 | alta |
| [31] | Redução para psicologia | [Radar da Reforma Tributária](https://radardareformatributaria.com/reforma-tributaria-para-psicologos/) | 2026-10 | média |
| [32] | DMED 2027 | [Atlas Público](https://atlaspublico.com.br/noticias/receita-aprova-o-programa-da-dmed-2027-para-anos-calendario-115910) (lido pelo resumo da busca) | 2026-12 | média |
| [33] | Preços de entrada | [Simples Agenda](https://www.simplesagenda.com.br/site/software-para-psicologo) (fornecedor) | s/d | média |

## Como foi feito e limites

- Pesquisa feita por um único agente, em sequência; páginas lidas por um leitor que às vezes resume trechos longos.
- Validação normal: sem verificador independente, sem rodada de contestação e sem a revisão de texto do BMAD.
- Os resumos intermediários de cada busca não foram salvos em arquivo, como o método pede; o registro está nas fontes abaixo e em `claims.md`.
- O que o nosso sistema tem ou não tem foi conferido por busca no código da branch `claude/next-block` (`e1e313f`), não no navegador.

## Quando reconferir

| O quê | Reconferir |
|---|---|
| Guia de IA do CFP (dezembro de 2025) | já vencido pelo prazo de 12 meses: conferir se há norma nova antes dos itens 3 e 5 |
| Cobrança da Meta e termos da Vercel | 01/01/2027 |
| Nome de usuário no WhatsApp | 01/02/2027 |
| Preços e recursos dos concorrentes | 01/03/2027 |
| NFS-e e IBS/CBS | 01/11/2027, ou antes de construir o item 10 |

Registro das afirmações: 6 verificadas por segunda fonte e 7 com fonte única, em `claims.md`.
