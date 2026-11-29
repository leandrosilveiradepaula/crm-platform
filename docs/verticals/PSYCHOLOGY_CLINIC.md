# Vertical: clínica de psicologia

Primeiro cliente real da plataforma: uma clínica de psicologia (a Winnicott). A plataforma continua genérica: a clínica é uma organização que escolhe modelos de configuração, sem nenhum nome de cliente no código (garantido em `test/lead-funnel.test.ts`).

Referência de escopo: proposta técnico-comercial enviada à clínica (novembro de 2026; arquivo do proprietário, fora do Git). Marco prioritário em 15/01/2027: agente de IA e central humana no WhatsApp + jornada do paciente no Kanban + integração com o Clínica Total. Depois disso, demais módulos do CRM, automações e indicadores.

Jornada administrativa do paciente (como na proposta): Novo contato → Em atendimento → Triagem → Avaliação agendada → Em acompanhamento → Encerrado / alta → Reativação autorizada, com saída "Não agendou" e motivo. Nenhum prontuário, diagnóstico, prescrição ou orientação terapêutica. O **Clínica Total é a fonte oficial** de agenda, pacientes e prontuário; o CRM é a camada de relacionamento e atendimento e nunca confirma um agendamento sem retorno válido dele.

## Bloco 1 — quadro de leads (implementado nesta branch)

- `src/config/lead-funnel.ts`: modelos de funil de leads por organização (`generic`, `psychology_clinic`), salvos em `app_settings` chave `lead_funnel`, com nomes de colunas editáveis. As colunas são valores de `leads.status`; as chaves armazenadas são compartilhadas entre modelos (`Novo`, `Em Contato`, `Convertido`, `Perdido`), então trocar de modelo não reescreve leads nem quebra a conversão (`LeadService` grava `Convertido`). Valor antigo `Desqualificado` aparece em `Perdido`; status desconhecido aparece na primeira coluna.
- Motivos de saída por modelo (clínica: sem horário adequado, solicitou valores, vai avaliar, sem resposta, convênio não atendido, desistência, outro), gravados em `leads.lost_reason` (migration `20261129000000_platform_lead_journey`), escolhidos no cartão da coluna de saída e validados no servidor.
- Tipo de lead por organização: empresas (B2B: empresa, contato e e-mail obrigatórios) ou pessoas físicas (nome e telefone/WhatsApp obrigatórios; empresa e e-mail opcionais). A clínica usa pessoas físicas. Validado no servidor; como `leads.company` é NOT NULL, sem empresa grava-se o nome da pessoa.
- Tela Leads: visualização em quadro (Kanban) como padrão, com arrastar e soltar e também um seletor "mover para" em cada cartão (teclado e celular), origem do lead, tempo desde a chegada e atalho para abrir o WhatsApp (`wa.me`). Cartões e lista mostram o nome da etapa do funil da organização.
- Formulário do lead: campo Origem (`leads.source`) com sugestões (Instagram, WhatsApp, Indicação...).
- Configurações → Funil: novo bloco "Funil de Leads" (ação auditada `lead_funnel.save`, permissão `settings:configure_pipeline`).
- Mover lead: `updateLeadStage` exige `leads:edit` no servidor e só aceita colunas do funil da organização do usuário.
- Vocabulário: novo modelo `psychology_clinic` (sessões e atendimentos, pacotes e planos, convênio como parceiro que fatura, "Plano de Atendimento" como título da proposta), com as mesmas categorias armazenadas.
- Correção de segurança: `LeadService.updateLead` ignora `id`, `organization_id` e `created_at` vindos do cliente (antes um update podia trocar a organização do lead).

- Ficha do lead em gaveta lateral (clique ou Enter no cartão): etapa, "Ver conversa", marcar saída ou ganho, contato, origem com campanha/UTM, unidade, interesse e abas Histórico, Tarefas e Notas. Tarefas ficam em `activities.lead_id` e aparecem também em Atividades. Comparação com os prints da Clinia em `docs/ux/CLINIA_LEADS_COMPARISON.md`.

- Central de atendimento (`/atendimento`, menu Operação): três colunas (caixas e filas; lista com busca; conversa aberta). Caixas: todas abertas, minhas, sem responsável, com o assistente, com a equipe, encerradas. Ações: "Atribuir a mim"/liberar, "Assumir do assistente" (pausa o agente e torna a pessoa responsável se ninguém for) e "Devolver ao assistente", encerrar/reabrir, notas internas. Conversas ligadas ao lead (link abre a ficha em `/leads?lead=`). Migration `20261129000100_platform_service_inbox` (conversa sem negócio obrigatório, `lead_id`, `assigned_to`, `queue`, `handled_by`, canal Instagram e chat do site, `sender_type`, ids externos únicos para deduplicar webhooks). Ações exigem `leads:edit` e ficam na organização do usuário. Responder ao contato ainda não existe: depende do WhatsApp oficial conectado (Bloco 3); a tela diz isso.

- Configuração do assistente virtual (Configurações → Assistente, `app_settings` chave `service_agent`, ação auditada `service_agent.save`, só administrador): nome e tom, saudação, sobre a organização, serviços, unidades e modalidade, convênios, horário da equipe, política de valores, perguntas frequentes, quando passar para a equipe e modo saúde (liga por padrão quando o funil é `psychology_clinic`). Regras obrigatórias não editáveis e prévia exata das instruções (`buildServiceAgentInstructions` em `src/config/service-agent.ts`). Ainda não responde ninguém: depende do canal e da chave de IA (Bloco 3).

- Documentos de referência do assistente (Configurações → Assistente): enviar PDF, Word (.docx), TXT, Markdown ou CSV até 5 MB, ou colar texto; o servidor lê o texto (`src/lib/document-text.ts`) e guarda só ele em `service_agent_documents` (migration `20261129000200`), sem o arquivo original. Cada documento pode ser usado ou não e removido; limite de 30 documentos e 200 mil caracteres cada. Envio pela rota `/api/assistant/documents` (mesma origem, só administrador, auditado). Os documentos em uso entram nas instruções do assistente depois da configuração, que tem prioridade. Aviso para não enviar dados de pacientes. PDF escaneado (imagem) não tem texto; PDFs de alguns geradores não são lidos pela biblioteca atual e a tela pede outro formato.

- Conexão com a IA (Configurações → Assistente): provedor Claude (Anthropic), modelo (Opus, Sonnet ou Haiku 5.5) e nível de esforço; chave da API da conta da organização, cifrada no servidor com AES-256-GCM usando `CRM_SECRETS_KEY` (`src/lib/secret-box.ts`) e guardada em `service_agent_llm` (migration `20261129000300`), sem nunca voltar ao navegador (só os 4 últimos caracteres). "Testar conexão" faz uma chamada real e pequena ao provedor e guarda o resultado. Ações só de administrador e auditadas (`service_agent.llm.manage`). Sem `CRM_SECRETS_KEY` a tela avisa e não aceita chave. Outros provedores podem ser adicionados depois.

- Testar o assistente (Configurações → Assistente): conversa dentro do CRM com a configuração da tela (mesmo sem salvar), os documentos em uso e a chave, modelo e esforço salvos (`testServiceAgentConversation`, ação auditada `service_agent.test`, `ServiceAgentLlmService.reply`). Nada é guardado; até 20 mensagens de até 2.000 caracteres. As instruções ganham um aviso de ambiente de teste: o assistente não tem agenda nem ferramentas e não pode dizer que agendou. Sugestões prontas cobrem valores, convênio, agendamento e a regra de risco.

- Indicadores de leads (`/leads/indicadores`, botão "Indicadores" na tela Leads): por período de chegada (30, 90 dias, 12 meses ou tudo), total, em andamento, quantos chegaram à etapa final e quantos saíram; por etapa, quantos passaram, quantos estão nela e o tempo mediano de permanência (só passagens concluídas, a partir de `lead_events`); origem e responsável com taxa de chegada à etapa final; motivos de saída. Cálculo puro em `src/config/lead-journey-report.ts`; leitura paginada e filtrada por organização em `LeadService.getJourneyReportData`. Leads anteriores ao histórico contam só pela etapa atual, e a tela avisa.

- Jornada completa (migration `20261130000000_platform_lead_events`): `lead_events` grava criação, cada mudança de etapa (de, para, motivo), troca de responsável e conversão, com quem fez (pessoa, assistente, integração ou sistema); a aba Histórico da ficha mostra isso. `leads.owner_id` liga o lead a um usuário ativo da organização, escolhido na ficha (`setLeadOwner`, `leads:edit`); o texto antigo `leads.owner` só aparece quando não há usuário. Conversão: organizações de pessoas físicas não criam empresa nem oportunidade, o botão move o lead para a etapa final do funil; a conversão B2B passou a exigir `leads:edit` e só copia campos permitidos (antes aceitava qualquer coluna vinda do navegador). Filtros do Kanban por origem, unidade, responsável e data de chegada (`src/config/lead-journey.ts`).

Pendências conhecidas deste bloco: movimentação automática por eventos (agendamento confirmado, falta, comparecimento) depende do Clínica Total e do agente.

## Bloco 2 — origem e campanha dos contatos (precisa de contas)

A proposta pede registrar origem, campanha, unidade, interesse e responsável. O Instagram entra como uma das origens:

Meta Lead Ads: webhook `leadgen` da página → rota do CRM valida assinatura (`X-Hub-Signature-256` com o app secret) → busca os campos do lead na Graph API com token da página → cria lead em `Novo`, `source = 'Instagram'`, campanha/anúncio/formulário em colunas próprias, deduplicando por `leadgen_id`. Cada organização liga a própria página; tokens ficam no servidor, nunca no navegador. Precisa de: Gerenciador de Negócios da Meta com a página e a conta do Instagram da clínica, um app Meta com a permissão `leads_retrieval` e `pages_manage_metadata`, e acesso de administrador à página.

## Bloco 3 — agente de WhatsApp (ponto de partida do projeto, precisa de contas)

Canal recomendado: WhatsApp Business Platform (Cloud API oficial da Meta). Provedores oficiais (BSPs, ex.: Twilio, 360dialog) são alternativa se a clínica preferir suporte e cobrança em reais. APIs não oficiais (que espelham o WhatsApp Web) ficam fora: risco de bloqueio do número e de vazamento de conversas.

Central de atendimento (prioridade da proposta): caixa de entrada compartilhada, filas e status, distribuição por equipe/unidade/disponibilidade, atribuição e transferência sem duplicidade, notas internas, anexos e respostas rápidas, a equipe assume a conversa pausando o agente e devolve depois, alertas de espera para supervisores.

Integração com o Clínica Total (caminho crítico): consulta de serviços, profissionais, convênios e horários; localização e cadastro autorizado de pacientes; agendar, confirmar, cancelar e remarcar; status de comparecimento e faltas se a API oferecer. Se o Clínica Total não responder, a solicitação fica pendente para a recepção. Depende da contratação/liberação da API, documentação e credenciais pela clínica.

Desenho do agente:
- Webhook de mensagens → `omnichannel_conversations`/`omnichannel_messages` (já existem; hoje exigem `deal_id` e não aceitam canal `instagram`, então uma migration vai relaxar isso para vincular a conversa ao lead).
- Claude responde dentro da janela de 24 h; fora dela, só com modelos de mensagem aprovados pela Meta.
- Ferramentas do agente: base de conhecimento validada pela clínica (serviços, unidades, horários, convênios, tom de voz), consultar horários e agendar/remarcar/cancelar via Clínica Total, mover o contato na jornada, registrar observações administrativas, passar para uma pessoa. Disponível 24 h; a equipe humana segue os horários da clínica.
- Regras: o agente não faz atendimento psicológico nem triagem clínica; ao sinal de sofrimento grave ou risco, para, chama a equipe imediatamente e informa o CVV (188). Transparência de que é um assistente virtual. LGPD: dados de saúde são sensíveis, então a conversa guarda o mínimo necessário, com acesso restrito à organização e prazo de retenção definido pela clínica.
- Painel: caixa de conversas por lead, com botão para a equipe assumir a conversa e devolver ao agente.

Contas e acessos necessários: número de WhatsApp da clínica no WhatsApp Business Platform (verificação da empresa na Meta), API, documentação e credenciais do Clínica Total, chave da API do Claude, e o ambiente de homologação (Supabase/Vercel) já pendente. Custos de terceiros (Meta, IA, hospedagem, API do Clínica Total) ficam com a clínica, conforme a proposta.

Cronograma da proposta: imersão e validação de acessos de 07 a 11/12/2026; agente e central em paralelo com a jornada no Kanban de 14/12 a 08/01; homologação, treinamento e entrada em operação de 11 a 15/01/2027.
