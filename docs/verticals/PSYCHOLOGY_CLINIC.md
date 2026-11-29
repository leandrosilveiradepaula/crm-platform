# Vertical: clínica de psicologia

Primeiro cliente real da plataforma: uma clínica de psicologia (a Winnicott). A plataforma continua genérica: a clínica é uma organização que escolhe modelos de configuração, sem nenhum nome de cliente no código (garantido em `test/lead-funnel.test.ts`).

Jornada comercial do cliente: anúncio no Instagram → lead → conversa no WhatsApp → consulta agendada → consulta realizada → paciente fecha o atendimento. Somente jornada comercial: nenhum prontuário, anotação clínica ou dado de saúde nesta fase.

## Bloco 1 — quadro de leads (implementado nesta branch)

- `src/config/lead-funnel.ts`: modelos de funil de leads por organização (`generic`, `psychology_clinic`), salvos em `app_settings` chave `lead_funnel`, com nomes de colunas editáveis. As colunas são valores de `leads.status`; as chaves armazenadas são compartilhadas entre modelos (`Novo`, `Em Contato`, `Convertido`, `Perdido`), então trocar de modelo não reescreve leads nem quebra a conversão (`LeadService` grava `Convertido`). Valor antigo `Desqualificado` aparece em `Perdido`; status desconhecido aparece na primeira coluna.
- Tela Leads: visualização em quadro (Kanban) como padrão, com arrastar e soltar e também um seletor "mover para" em cada cartão (teclado e celular), origem do lead, tempo desde a chegada e atalho para abrir o WhatsApp (`wa.me`). Cartões e lista mostram o nome da etapa do funil da organização.
- Formulário do lead: campo Origem (`leads.source`) com sugestões (Instagram, WhatsApp, Indicação...).
- Configurações → Funil: novo bloco "Funil de Leads" (ação auditada `lead_funnel.save`, permissão `settings:configure_pipeline`).
- Mover lead: `updateLeadStage` exige `leads:edit` no servidor e só aceita colunas do funil da organização do usuário.
- Vocabulário: novo modelo `psychology_clinic` (sessões e atendimentos, pacotes e planos, convênio como parceiro que fatura, "Plano de Atendimento" como título da proposta), com as mesmas categorias armazenadas.
- Correção de segurança: `LeadService.updateLead` ignora `id`, `organization_id` e `created_at` vindos do cliente (antes um update podia trocar a organização do lead).

Pendências conhecidas deste bloco: o cadastro de lead ainda exige Empresa e E-mail (regra herdada de B2B; para pessoa física a clínica precisa repetir o nome); conversão de lead ainda cria empresa e oportunidade B2B; nenhuma migration nova (status é texto livre).

## Bloco 2 — entrada automática dos leads do Instagram (próximo, precisa de contas)

Meta Lead Ads: webhook `leadgen` da página → rota do CRM valida assinatura (`X-Hub-Signature-256` com o app secret) → busca os campos do lead na Graph API com token da página → cria lead em `Novo`, `source = 'Instagram'`, campanha/anúncio/formulário em colunas próprias, deduplicando por `leadgen_id`. Cada organização liga a própria página; tokens ficam no servidor, nunca no navegador. Precisa de: Gerenciador de Negócios da Meta com a página e a conta do Instagram da clínica, um app Meta com a permissão `leads_retrieval` e `pages_manage_metadata`, e acesso de administrador à página.

## Bloco 3 — agente de WhatsApp (ponto de partida do projeto, precisa de contas)

Canal recomendado: WhatsApp Business Platform (Cloud API oficial da Meta). Provedores oficiais (BSPs, ex.: Twilio, 360dialog) são alternativa se a clínica preferir suporte e cobrança em reais. APIs não oficiais (que espelham o WhatsApp Web) ficam fora: risco de bloqueio do número e de vazamento de conversas.

Desenho do agente:
- Webhook de mensagens → `omnichannel_conversations`/`omnichannel_messages` (já existem; hoje exigem `deal_id` e não aceitam canal `instagram`, então uma migration vai relaxar isso para vincular a conversa ao lead).
- Claude responde dentro da janela de 24 h; fora dela, só com modelos de mensagem aprovados pela Meta.
- Ferramentas do agente: consultar horários livres, marcar/remarcar/cancelar consulta (atividade do tipo reunião no CRM, ou a agenda que a clínica já usa), mover o lead no funil, registrar observações comerciais, passar para uma pessoa.
- Regras: o agente não faz atendimento psicológico nem triagem clínica; ao sinal de sofrimento grave ou risco, para, chama a equipe imediatamente e informa o CVV (188). Transparência de que é um assistente virtual. LGPD: dados de saúde são sensíveis, então a conversa guarda o mínimo necessário, com acesso restrito à organização e prazo de retenção definido pela clínica.
- Painel: caixa de conversas por lead, com botão para a equipe assumir a conversa e devolver ao agente.

Contas necessárias: número de telefone dedicado ao WhatsApp Business, conta WhatsApp Business na Meta (verificação da empresa), chave da API do Claude, definição da agenda (agenda do CRM ou Google Agenda da clínica), e o ambiente de homologação (Supabase/Vercel) já pendente.
