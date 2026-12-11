-- Dados de demonstração da clínica de psicologia (fictícios).
--
-- Para apresentar o CRM sem WhatsApp oficial nem sistema de agenda externo:
-- pessoas em todas as etapas da jornada, conversas simuladas (as respostas
-- não saem do CRM), agenda simulada com presenças e faltas, lista de espera,
-- tarefas e uma configuração de agenda com serviços e profissionais.
--
-- Nomes, telefones (11) 90000-00NN e e-mails @exemplo.com são inventados.
-- Tudo fica marcado e sai com clinic-demo-remove.sql. Rodar de novo apaga a
-- demonstração anterior e recria com as datas de hoje (conversas nas
-- últimas horas, consultas de hoje, amanhã e das últimas semanas).
--
-- Organização: a que usa a jornada "Clínica de psicologia".

DO $$
DECLARE
  org uuid;
  owner_a uuid;   -- administrador
  owner_b uuid;   -- equipe
  tz constant text := 'America/Sao_Paulo';
  d0 date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
BEGIN
  SELECT organization_id INTO org FROM public.app_settings
   WHERE key = 'lead_funnel' AND value->>'preset' = 'psychology_clinic' AND organization_id IS NOT NULL
   ORDER BY updated_at DESC NULLS LAST LIMIT 1;
  IF org IS NULL THEN RAISE EXCEPTION 'Nenhuma organização com a jornada de clínica de psicologia.'; END IF;

  SELECT id INTO owner_a FROM public.profiles WHERE organization_id = org AND role = 'admin' ORDER BY created_at LIMIT 1;
  SELECT id INTO owner_b FROM public.profiles WHERE organization_id = org AND role <> 'admin' ORDER BY created_at LIMIT 1;
  owner_b := COALESCE(owner_b, owner_a);

  -- 1. Remove a demonstração anterior (mesmas regras de clinic-demo-remove.sql).
  DELETE FROM public.team_messages WHERE organization_id = org AND conversation_id IN (
    SELECT id FROM public.omnichannel_conversations WHERE organization_id = org AND external_id LIKE 'sim:demo-%');
  DELETE FROM public.omnichannel_conversations WHERE organization_id = org AND external_id LIKE 'sim:demo-%';
  DELETE FROM public.appointments WHERE organization_id = org AND external_id LIKE 'demo-%';
  DELETE FROM public.activities WHERE organization_id = org AND related_to @> '{"demo": true}'::jsonb;
  DELETE FROM public.leads WHERE organization_id = org AND external_ref LIKE 'demo:%';

  -- 2. Agenda: provedor simulado com serviços e profissionais fictícios (mantém o que já existir).
  UPDATE public.app_settings SET value = jsonb_set(jsonb_set(jsonb_set(value,
      '{provider}', '"simulated"'),
      '{services}', COALESCE((SELECT jsonb_agg(s) FROM jsonb_array_elements(COALESCE(value->'services', '[]')) s WHERE s->>'id' NOT LIKE 'demo-%'), '[]'::jsonb) || '[
        {"id":"demo-avaliacao","name":"Avaliação inicial","durationMinutes":50},
        {"id":"demo-psicoterapia","name":"Psicoterapia individual","durationMinutes":50},
        {"id":"demo-casal","name":"Terapia de casal","durationMinutes":80},
        {"id":"demo-infantil","name":"Psicoterapia infantil","durationMinutes":50},
        {"id":"demo-neuro","name":"Avaliação neuropsicológica","durationMinutes":90}]'::jsonb),
      '{professionals}', COALESCE((SELECT jsonb_agg(p) FROM jsonb_array_elements(COALESCE(value->'professionals', '[]')) p WHERE p->>'id' NOT LIKE 'demo-%'), '[]'::jsonb) || '[
        {"id":"demo-helena","name":"Helena Duarte","serviceIds":["demo-avaliacao","demo-psicoterapia","demo-casal"]},
        {"id":"demo-rafael","name":"Rafael Moreira","serviceIds":["demo-avaliacao","demo-psicoterapia","demo-neuro"]},
        {"id":"demo-camila","name":"Camila Torres","serviceIds":["demo-avaliacao","demo-psicoterapia","demo-infantil"]}]'::jsonb),
      updated_at = now()
   WHERE organization_id = org AND key = 'scheduling';

  -- 3. Pessoas. created: dias atrás; owner: a (adm), b (equipe) ou nulo.
  CREATE TEMP TABLE demo_people ON COMMIT DROP AS
  SELECT * FROM (VALUES
    (1,  'Mariana Albuquerque', 'Novo',                  'Instagram', 'instagram', 'click_to_whatsapp', 'Ansiedade - adultos', 'Psicoterapia individual (adulto)', 0.2, NULL, 0,   NULL, 'Viu o anúncio no Instagram. Prefere online, à noite.'),
    (2,  'Pedro Henrique Lopes','Novo',                  'WhatsApp',  'whatsapp',  NULL,                NULL,                  'Avaliação neuropsicológica',        0.1, NULL, 0,   NULL, NULL),
    (3,  'Juliana Ferraz',      'Novo',                  'Site',      'site',      'formulario',        NULL,                  'Terapia de casal',                  1,   NULL, 0,   NULL, 'Preencheu o formulário do site pedindo horários de sábado.'),
    (4,  'Lucas Martins',       'Novo',                  'Instagram', 'instagram', 'profile_to_whatsapp', NULL,                'Psicoterapia infantil (filho de 8 anos)', 1, NULL, 0, NULL, NULL),
    (5,  'Beatriz Nogueira',    'Em Contato',            'Instagram', 'instagram', 'click_to_whatsapp', 'Ansiedade - adultos', 'Psicoterapia individual (adulto)', 2,   'a',  0,   NULL, 'Perguntou sobre convênio Unimed e reembolso.'),
    (6,  'Gabriel Souza',       'Em Contato',            'Google',    'google',    'cpc',               'Psicólogo perto de mim', 'Psicoterapia individual (adulto)', 3, 'b',  0,   NULL, NULL),
    (7,  'Larissa Campos',      'Em Contato',            'Indicação', NULL,        NULL,                NULL,                  'Terapia de casal',                  3,   'b',  0,   NULL, 'Indicada por paciente. Só consegue após as 18h.'),
    (8,  'Thiago Ribeiro',      'Em Contato',            'WhatsApp',  'whatsapp',  NULL,                NULL,                  'Avaliação neuropsicológica',        4,   NULL, 0,   NULL, NULL),
    (9,  'Fernanda Lima',       'Triagem',               'Instagram', 'instagram', 'click_to_whatsapp', 'Ansiedade - adultos', 'Psicoterapia individual (adulto)', 5,   'a',  0,   NULL, 'Particular. Prefere presencial às terças.'),
    (10, 'Rodrigo Azevedo',     'Triagem',               'Site',      'site',      'formulario',        NULL,                  'Psicoterapia infantil (filha de 6 anos)', 6, 'b', 0,  NULL, 'Quer horário pela manhã com a Camila.'),
    (11, 'Camila Rocha',        'Triagem',               'Indicação', NULL,        NULL,                NULL,                  'Psicoterapia individual (adulto)', 6,   'a',  0,   NULL, 'Desmarcou a avaliação de hoje; está na lista de espera.'),
    (12, 'Ana Clara Mendes',    'Avaliação agendada',    'Instagram', 'instagram', 'click_to_whatsapp', 'Ansiedade - adultos', 'Psicoterapia individual (adulto)', 7,   'b',  180, NULL, 'Agendou pelo assistente virtual.'),
    (13, 'Felipe Andrade',      'Avaliação agendada',    'Google',    'google',    'cpc',               'Psicólogo perto de mim', 'Psicoterapia individual (adulto)', 8, 'a',  180, NULL, 'Confirmou a avaliação de hoje.'),
    (14, 'Patrícia Gomes',      'Avaliação agendada',    'WhatsApp',  'whatsapp',  NULL,                NULL,                  'Avaliação neuropsicológica',        9,   'b',  180, NULL, NULL),
    (15, 'Rafaela Teixeira',    'Avaliação agendada',    'Instagram', 'instagram', 'profile_to_whatsapp', NULL,                'Psicoterapia individual (adulto)', 10,  'a',  180, NULL, NULL),
    (16, 'Bruno Carvalho',      'Convertido',            'Indicação', NULL,        NULL,                NULL,                  'Psicoterapia individual (adulto)', 32,  'a',  720, NULL, 'Sessões semanais com Helena. Pediu para remarcar a de hoje.'),
    (17, 'Letícia Barros',      'Convertido',            'Instagram', 'instagram', 'click_to_whatsapp', 'Ansiedade - adultos', 'Psicoterapia individual (adulto)', 35,  'b',  720, NULL, NULL),
    (18, 'Marcelo Pires',       'Convertido',            'Google',    'google',    'cpc',               'Psicólogo perto de mim', 'Psicoterapia individual (adulto)', 38, 'a', 720, NULL, 'Faltou na semana passada. Pede recibo mensal para reembolso.'),
    (19, 'Sofia Cardoso',       'Convertido',            'Site',      'site',      'formulario',        NULL,                  'Psicoterapia individual (adulto)', 26,  'b',  720, NULL, NULL),
    (20, 'Daniel Freitas',      'Convertido',            'Instagram', 'instagram', 'click_to_whatsapp', 'Ansiedade - adultos', 'Psicoterapia individual (adulto)', 27,  'b',  720, NULL, NULL),
    (21, 'Vanessa Moura',       'Encerrado',             'Indicação', NULL,        NULL,                NULL,                  'Psicoterapia individual (adulto)', 120, 'a',  0,   NULL, 'Alta combinada após 12 sessões.'),
    (22, 'Eduardo Santana',     'Reativação autorizada', 'WhatsApp',  'whatsapp',  NULL,                NULL,                  'Psicoterapia individual (adulto)', 200, 'b',  0,   NULL, 'Autorizou novo contato para retomar em dezembro.'),
    (23, 'Aline Correia',       'Perdido',               'Instagram', 'instagram', 'click_to_whatsapp', 'Ansiedade - adultos', 'Psicoterapia individual (adulto)', 12,  NULL, 0,   'Sem horário adequado', NULL),
    (24, 'Ricardo Neves',       'Perdido',               'Site',      'site',      'formulario',        NULL,                  'Avaliação neuropsicológica',        15,  'b',  0,   'Convênio não atendido', NULL)
  ) AS t(n, name, stage, source, utm_source, utm_medium, utm_campaign, interest, created_days, owner, value, lost_reason, notes);

  CREATE TEMP TABLE demo_leads (n int PRIMARY KEY, id uuid, created timestamptz) ON COMMIT DROP;

  WITH ins AS (
    INSERT INTO public.leads (organization_id, name, contact_name, company, phone, mobile_phone, email, status, source, origin,
      utm_source, utm_medium, utm_campaign, interest, value, owner_id, assigned_to, lost_reason, notes, city, state, external_ref, created_at, updated_at)
    SELECT org, p.name, p.name, p.name,
      format('(11) 90000-%s', lpad(p.n::text, 4, '0')), format('(11) 90000-%s', lpad(p.n::text, 4, '0')),
      CASE WHEN p.n % 3 = 0 THEN lower(translate(split_part(p.name, ' ', 1), 'áâãéêíóôõúç', 'aaaeeiooouc')) || '@exemplo.com' END,
      p.stage, p.source, p.source, p.utm_source, p.utm_medium, p.utm_campaign, p.interest, NULLIF(p.value, 0),
      CASE p.owner WHEN 'a' THEN owner_a WHEN 'b' THEN owner_b END,
      CASE p.owner WHEN 'a' THEN owner_a WHEN 'b' THEN owner_b END,
      p.lost_reason, p.notes, 'São Paulo', 'SP', 'demo:clinic:' || p.n,
      now() - make_interval(secs => p.created_days * 86400), now() - make_interval(secs => p.created_days * 86400 * 0.3)
    FROM demo_people p
    RETURNING id, external_ref, created_at)
  INSERT INTO demo_leads SELECT split_part(external_ref, ':', 3)::int, id, created_at FROM ins;

  -- Histórico da jornada: criação e passagem pelas etapas até a atual.
  INSERT INTO public.lead_events (organization_id, lead_id, kind, from_status, to_status, lost_reason, owner_id, actor_type, actor_id, created_at)
  SELECT org, l.id, 'created', NULL, 'Novo', NULL, NULL, 'integration', NULL, l.created
  FROM demo_leads l;

  INSERT INTO public.lead_events (organization_id, lead_id, kind, from_status, to_status, lost_reason, owner_id, actor_type, actor_id, created_at)
  SELECT org, l.id, CASE WHEN s.to_status = 'Convertido' THEN 'converted' ELSE 'stage' END, s.from_status, s.to_status,
         CASE WHEN s.to_status = 'Perdido' THEN p.lost_reason END, NULL,
         CASE WHEN s.step = 1 THEN 'agent' ELSE 'user' END, CASE WHEN s.step = 1 THEN NULL ELSE owner_a END,
         l.created + (now() - l.created) * (s.step::numeric / (s.total + 1))
  FROM demo_people p JOIN demo_leads l ON l.n = p.n
  CROSS JOIN LATERAL (
    SELECT row_number() OVER () AS step, count(*) OVER () AS total, path.f AS from_status, path.t AS to_status
    FROM unnest(
      CASE p.stage
        WHEN 'Em Contato' THEN ARRAY['Novo']
        WHEN 'Triagem' THEN ARRAY['Novo','Em Contato']
        WHEN 'Avaliação agendada' THEN ARRAY['Novo','Em Contato','Triagem']
        WHEN 'Convertido' THEN ARRAY['Novo','Em Contato','Triagem','Avaliação agendada']
        WHEN 'Encerrado' THEN ARRAY['Novo','Em Contato','Triagem','Avaliação agendada','Convertido']
        WHEN 'Reativação autorizada' THEN ARRAY['Novo','Em Contato','Triagem','Avaliação agendada','Convertido','Encerrado']
        WHEN 'Perdido' THEN ARRAY['Novo','Em Contato']
        ELSE ARRAY[]::text[] END,
      CASE p.stage
        WHEN 'Em Contato' THEN ARRAY['Em Contato']
        WHEN 'Triagem' THEN ARRAY['Em Contato','Triagem']
        WHEN 'Avaliação agendada' THEN ARRAY['Em Contato','Triagem','Avaliação agendada']
        WHEN 'Convertido' THEN ARRAY['Em Contato','Triagem','Avaliação agendada','Convertido']
        WHEN 'Encerrado' THEN ARRAY['Em Contato','Triagem','Avaliação agendada','Convertido','Encerrado']
        WHEN 'Reativação autorizada' THEN ARRAY['Em Contato','Triagem','Avaliação agendada','Convertido','Encerrado','Reativação autorizada']
        WHEN 'Perdido' THEN ARRAY['Em Contato','Perdido']
        ELSE ARRAY[]::text[] END) AS path(f, t)
  ) s;

  INSERT INTO public.lead_events (organization_id, lead_id, kind, owner_id, actor_type, actor_id, created_at)
  SELECT org, l.id, 'owner', CASE p.owner WHEN 'a' THEN owner_a ELSE owner_b END, 'user', owner_a, l.created + (now() - l.created) * 0.2
  FROM demo_people p JOIN demo_leads l ON l.n = p.n WHERE p.owner IS NOT NULL;

  -- 4. Conversas simuladas (WhatsApp de demonstração: as respostas ficam no CRM).
  CREATE TEMP TABLE demo_conv (n int PRIMARY KEY, id uuid) ON COMMIT DROP;
  WITH c(n, status, handled_by, queue, owner, unread, closed_hours) AS (VALUES
      (1,  'active', 'agent', 'Recepção',     NULL, 0, NULL),
      (2,  'active', 'agent', 'Recepção',     NULL, 0, NULL),
      (5,  'active', 'human', 'Recepção',     'a',  2, NULL),
      (6,  'active', 'human', 'Recepção',     'b',  1, NULL),
      (8,  'pending','human', 'Agendamentos', NULL, 1, NULL),
      (9,  'active', 'agent', 'Recepção',     NULL, 0, NULL),
      (12, 'active', 'agent', 'Agendamentos', NULL, 0, NULL),
      (13, 'active', 'agent', 'Agendamentos', NULL, 0, NULL),
      (16, 'active', 'human', 'Agendamentos', 'a',  2, NULL),
      (18, 'active', 'human', 'Financeiro',   'b',  0, NULL),
      (19, 'closed', 'human', 'Recepção',     'b',  0, 20),
      (21, 'closed', 'human', 'Recepção',     'a',  0, 170),
      (23, 'closed', 'agent', 'Recepção',     NULL, 0, 200)),
  ins AS (
    INSERT INTO public.omnichannel_conversations (organization_id, channel, external_id, lead_id, contact_name, contact_phone,
      status, handled_by, queue, assigned_to, unread_count, is_simulated, closed_at, created_at)
    SELECT org, 'whatsapp', 'sim:demo-' || c.n, l.id, p.name, '551190000' || lpad(c.n::text, 4, '0'),
      c.status, c.handled_by, c.queue, CASE c.owner WHEN 'a' THEN owner_a WHEN 'b' THEN owner_b END, c.unread, true,
      CASE WHEN c.closed_hours IS NOT NULL THEN now() - make_interval(hours => c.closed_hours) END,
      now() - interval '1 day'
    FROM c JOIN demo_leads l ON l.n = c.n JOIN demo_people p ON p.n = c.n
    RETURNING id, external_id)
  INSERT INTO demo_conv SELECT replace(external_id, 'sim:demo-', '')::int, id FROM ins;

  -- Mensagens: minutos atrás, quem falou (contact, agent, human-a, human-b, system, note-a, note-b) e o texto.
  INSERT INTO public.omnichannel_messages (organization_id, conversation_id, direction, sender_type, sender_id, content, metadata, read_at, created_at)
  SELECT org, dc.id,
    CASE WHEN m.who = 'contact' THEN 'inbound' ELSE 'outbound' END,
    split_part(m.who, '-', 1),
    CASE WHEN m.who LIKE '%-a' THEN owner_a WHEN m.who LIKE '%-b' THEN owner_b END,
    m.body,
    CASE WHEN m.who IN ('agent', 'human-a', 'human-b') THEN '{"status":"read"}'::jsonb ELSE '{}'::jsonb END,
    CASE WHEN m.who = 'contact' AND m.unread THEN NULL ELSE now() - make_interval(mins => m.ago) END,
    now() - make_interval(mins => m.ago)
  FROM (VALUES
    (1, 16, 'contact', false, 'Oi! Vi o anúncio de vocês no Instagram. Vocês atendem adultos com ansiedade?'),
    (1, 16, 'agent',   false, 'Olá, Mariana! Sou o assistente virtual da Clínica Winnicott. Atendemos sim, presencial e online. Posso fazer algumas perguntas rápidas para encontrar o melhor horário?'),
    (1, 13, 'contact', false, 'Pode sim'),
    (1, 13, 'agent',   false, 'Você prefere atendimento presencial ou online? E qual período fica melhor: manhã, tarde ou noite?'),
    (1, 4,  'contact', false, 'Online, de preferência depois das 18h'),
    (1, 3,  'agent',   false, 'Perfeito, Mariana! Temos horários online na terça às 18h30 e na quinta às 19h. Qual fica melhor para você?'),
    (2, 9,  'contact', false, 'Boa tarde. Gostaria de informações sobre avaliação neuropsicológica para adulto'),
    (2, 9,  'agent',   false, 'Boa tarde, Pedro! A avaliação neuropsicológica tem entrevista inicial, sessões de testes e uma devolutiva com laudo. Ela é para você mesmo?'),
    (2, 2,  'contact', false, 'Sim, para mim. Suspeita de TDAH'),
    (2, 1,  'contact', false, 'Quanto tempo leva para sair o laudo?'),
    (2, 0,  'agent',   false, 'O prazo do laudo depende de quantas sessões de testes forem necessárias, e a equipe confirma isso na entrevista inicial. Quer que eu veja os horários para começar?'),
    (5, 55, 'contact', false, 'Boa tarde, gostaria de saber o valor da sessão'),
    (5, 55, 'agent',   false, 'Oi, Beatriz! Para falar de valores e convênios vou te passar para a nossa recepção, tudo bem?'),
    (5, 54, 'system',  false, 'O assistente virtual passou a conversa para a equipe.'),
    (5, 45, 'human-a', false, 'Oi, Beatriz, tudo bem? A sessão individual é de 50 minutos e custa R$ 180,00. Você tem algum convênio?'),
    (5, 12, 'contact', true,  'Tenho Unimed, vocês aceitam?'),
    (5, 11, 'contact', true,  'Se não aceitar, consigo reembolso?'),
    (6, 90, 'contact', false, 'Olá, encontrei vocês no Google. Vocês têm horário na quinta de manhã?'),
    (6, 89, 'agent',   false, 'Olá, Gabriel! Vou pedir para a recepção conferir os horários de quinta com você.'),
    (6, 89, 'system',  false, 'O assistente virtual passou a conversa para a equipe.'),
    (6, 80, 'human-b', false, 'Oi, Gabriel! Temos quinta às 9h com o Rafael ou às 11h com a Camila. Qual prefere?'),
    (6, 35, 'contact', true,  'Às 9h fica ótimo. Precisa levar algum documento?'),
    (8, 40, 'contact', false, 'Quero marcar a avaliação neuropsicológica do meu filho'),
    (8, 39, 'agent',   false, 'Claro, Thiago! A avaliação de crianças é feita pela nossa equipe de agendamentos. Já estou passando sua conversa para eles.'),
    (8, 38, 'system',  false, 'O assistente virtual passou a conversa para a equipe.'),
    (8, 22, 'contact', true,  'Ok, fico no aguardo'),
    (9, 300, 'contact', false, 'Oi, quero começar terapia'),
    (9, 299, 'agent',  false, 'Que bom que você procurou a gente, Fernanda! Você prefere presencial ou online?'),
    (9, 280, 'contact', false, 'Presencial, às terças'),
    (9, 279, 'agent',  false, 'Anotado. Será particular ou por convênio?'),
    (9, 240, 'contact', false, 'Particular'),
    (9, 239, 'agent',  false, 'Perfeito. Vou deixar sua triagem pronta e a recepção te envia as opções de terça ainda hoje.'),
    (12, 1500, 'contact', false, 'Oi, vi o post sobre ansiedade. Queria marcar uma avaliação'),
    (12, 1499, 'agent', false, 'Olá, Ana Clara! Tenho estes horários para a avaliação inicial: amanhã às 9h com a Camila ou às 14h com o Rafael. Qual prefere?'),
    (12, 1490, 'contact', false, 'Amanhã às 9h'),
    (12, 1489, 'agent', false, 'Pronto! Sua avaliação inicial está marcada para amanhã às 9h com a Camila Torres. Se precisar remarcar, é só me avisar por aqui.'),
    (12, 1489, 'system', false, 'Avaliação agendada pelo assistente virtual.'),
    (13, 180, 'agent',  false, 'Bom dia, Felipe! Passando para lembrar da sua avaliação inicial hoje às 10h com a Helena Duarte. Você confirma?'),
    (13, 170, 'contact', false, 'Confirmado, estarei aí. Obrigado!'),
    (13, 169, 'agent',  false, 'Combinado! Até logo.'),
    (16, 30, 'contact', false, 'Oi, aqui é o Bruno. Tive um imprevisto no trabalho hoje'),
    (16, 6,  'contact', true,  'Consigo passar minha sessão das 8h para outro dia esta semana?'),
    (16, 5,  'contact', true,  'Pode ser no fim da tarde'),
    (16, 4,  'note-a',  false, 'Helena tem 17h livre hoje (avaliação da Camila Rocha foi desmarcada). Oferecer esse horário.'),
    (18, 600, 'contact', false, 'Boa tarde! Preciso do recibo das sessões de novembro para pedir reembolso'),
    (18, 590, 'human-b', false, 'Boa tarde, Marcelo! Vou emitir e te mando ainda hoje por e-mail.'),
    (18, 589, 'note-b', false, 'Conferir CPF no cadastro antes de emitir o recibo.'),
    (18, 560, 'human-b', false, 'Recibo enviado! Confere aí e me avisa se precisar de algo.'),
    (18, 555, 'contact', false, 'Recebi, obrigado!'),
    (19, 1300, 'contact', false, 'Posso trocar minha sessão de amanhã para as 10h?'),
    (19, 1290, 'human-b', false, 'Pode sim, Sofia! Já deixei amanhã às 10h com a Camila.'),
    (19, 1285, 'contact', false, 'Perfeito, obrigada'),
    (21, 10300, 'contact', false, 'Queria agradecer por todo o acompanhamento'),
    (21, 10280, 'human-a', false, 'Ficamos muito felizes, Vanessa! Qualquer coisa, estamos por aqui.'),
    (23, 12100, 'contact', false, 'Vocês têm horário de manhã cedo?'),
    (23, 12099, 'agent', false, 'No momento os horários de manhã estão completos. Posso te colocar na lista de espera?'),
    (23, 12050, 'contact', false, 'Não precisa, obrigada. Vou procurar mais perto do trabalho')
  ) AS m(n, ago, who, unread, body)
  JOIN demo_conv dc ON dc.n = m.n;

  UPDATE public.omnichannel_conversations c SET
    last_message_at = (SELECT max(created_at) FROM public.omnichannel_messages m WHERE m.conversation_id = c.id),
    last_inbound_at = (SELECT max(created_at) FROM public.omnichannel_messages m WHERE m.conversation_id = c.id AND m.sender_type = 'contact'),
    created_at = (SELECT min(created_at) FROM public.omnichannel_messages m WHERE m.conversation_id = c.id)
  WHERE c.organization_id = org AND c.external_id LIKE 'sim:demo-%';

  -- Uma conversa da equipe no chat interno, ligada a uma conversa de paciente.
  INSERT INTO public.team_messages (organization_id, author_id, content, conversation_id, created_at)
  SELECT org, owner_a, 'Alguém consegue ver se a Helena atende Bruno às 17h hoje?', dc.id, now() - interval '3 minutes'
  FROM demo_conv dc WHERE dc.n = 16;

  -- 5. Agenda simulada. dia: dias a partir de hoje (fim de semana passa para segunda).
  INSERT INTO public.appointments (organization_id, lead_id, conversation_id, provider, external_id, service_id, service_name,
    professional_id, professional_name, starts_at, ends_at, status, booked_by_type, booked_by, cancelled_at, cancel_reason,
    contact_confirmed_at, attendance, attendance_at, created_at)
  SELECT org, l.id, dc.id, 'simulated', 'demo-' || a.k, s.id, s.name, pr.id, pr.name,
    st.starts_at, st.starts_at + make_interval(mins => s.minutes),
    CASE WHEN a.cancel IS NULL THEN 'confirmed' ELSE 'cancelled' END,
    CASE WHEN a.by_agent THEN 'agent' ELSE 'user' END, CASE WHEN a.by_agent THEN NULL ELSE owner_a END,
    CASE WHEN a.cancel IS NOT NULL THEN now() - interval '2 hours' END, a.cancel,
    CASE WHEN a.confirmed THEN st.starts_at - interval '6 hours' END,
    CASE WHEN a.cancel IS NOT NULL THEN NULL
         WHEN a.no_show AND st.starts_at + make_interval(mins => s.minutes) < now() THEN 'no_show'
         WHEN st.starts_at + make_interval(mins => s.minutes) < now() THEN 'attended' END,
    CASE WHEN a.cancel IS NULL AND st.starts_at + make_interval(mins => s.minutes) < now() THEN st.starts_at + make_interval(mins => s.minutes + 5) END,
    LEAST(now(), st.starts_at) - interval '5 days'
  FROM (VALUES
    -- hoje
    ('t1', 16, 0, '08:00', 'psicoterapia', 'helena', false, NULL, false, false),
    ('t2', 17, 0, '09:00', 'psicoterapia', 'rafael', false, NULL, true,  false),
    ('t3', 13, 0, '10:00', 'avaliacao',    'helena', true,  NULL, true,  false),
    ('t4', 18, 0, '15:00', 'psicoterapia', 'helena', false, NULL, false, false),
    ('t5', 15, 0, '14:00', 'avaliacao',    'rafael', true,  NULL, false, false),
    ('t6', 11, 0, '17:00', 'avaliacao',    'helena', false, 'Pediu para remarcar', false, false),
    ('t7', 20, 0, '11:00', 'psicoterapia', 'camila', false, NULL, true,  false),
    -- próximos dias
    ('n1', 12, 1, '09:00', 'avaliacao',    'camila', true,  NULL, true,  false),
    ('n2', 19, 1, '10:00', 'psicoterapia', 'camila', false, NULL, false, false),
    ('n3', 14, 2, '10:00', 'neuro',        'rafael', true,  NULL, false, false),
    ('n4', 16, 7, '08:00', 'psicoterapia', 'helena', false, NULL, false, false),
    ('n5', 17, 7, '09:00', 'psicoterapia', 'rafael', false, NULL, false, false),
    ('n6', 18, 7, '15:00', 'psicoterapia', 'helena', false, NULL, false, false),
    ('n7', 20, 7, '11:00', 'psicoterapia', 'camila', false, NULL, false, false),
    ('n8', 19, 8, '10:00', 'psicoterapia', 'camila', false, NULL, false, false),
    -- semanas anteriores (presenças e faltas)
    ('p1', 16, -7,  '08:00', 'psicoterapia', 'helena', false, NULL, false, false),
    ('p2', 17, -7,  '09:00', 'psicoterapia', 'rafael', false, NULL, false, false),
    ('p3', 18, -7,  '15:00', 'psicoterapia', 'helena', false, NULL, false, true),
    ('p4', 20, -7,  '11:00', 'psicoterapia', 'camila', false, NULL, false, false),
    ('p5', 19, -6,  '10:00', 'psicoterapia', 'camila', false, NULL, false, false),
    ('p6', 16, -14, '08:00', 'psicoterapia', 'helena', false, NULL, false, false),
    ('p7', 17, -14, '09:00', 'psicoterapia', 'rafael', false, NULL, false, false),
    ('p8', 18, -14, '15:00', 'psicoterapia', 'helena', false, NULL, false, false),
    ('p9', 20, -14, '11:00', 'psicoterapia', 'camila', false, NULL, false, true),
    ('p10', 19, -13, '10:00', 'psicoterapia', 'camila', false, NULL, false, false),
    ('p11', 16, -21, '08:00', 'avaliacao',   'helena', false, NULL, false, false),
    ('p12', 17, -21, '09:00', 'avaliacao',   'rafael', true,  NULL, false, false),
    ('p13', 18, -21, '15:00', 'avaliacao',   'helena', false, NULL, false, false),
    ('p14', 20, -20, '11:00', 'avaliacao',   'camila', true,  NULL, false, false),
    ('p15', 19, -20, '10:00', 'avaliacao',   'camila', false, NULL, false, false),
    ('p16', 24, -9,  '16:00', 'neuro',       'rafael', false, 'Convênio não atendido', false, false),
    ('p17', 23, -8,  '14:00', 'avaliacao',   'helena', true,  NULL, false, true),
    ('p18', 21, -35, '13:00', 'psicoterapia', 'helena', false, NULL, false, false),
    -- falta sem novo horário: aparece em Hoje → Faltaram e ainda não remarcaram
    ('p19', 10, -3,  '16:00', 'avaliacao',   'camila', false, NULL, true,  true)
  ) AS a(k, n, day_offset, at_time, service, prof, by_agent, cancel, confirmed, no_show)
  JOIN demo_leads l ON l.n = a.n
  LEFT JOIN demo_conv dc ON dc.n = a.n AND a.by_agent
  JOIN (VALUES
    ('avaliacao', 'demo-avaliacao', 'Avaliação inicial', 50),
    ('psicoterapia', 'demo-psicoterapia', 'Psicoterapia individual', 50),
    ('neuro', 'demo-neuro', 'Avaliação neuropsicológica', 90)) AS s(key, id, name, minutes) ON s.key = a.service
  JOIN (VALUES
    ('helena', 'demo-helena', 'Helena Duarte'),
    ('rafael', 'demo-rafael', 'Rafael Moreira'),
    ('camila', 'demo-camila', 'Camila Torres')) AS pr(key, id, name) ON pr.key = a.prof
  CROSS JOIN LATERAL (
    SELECT ((d + CASE extract(dow FROM d) WHEN 6 THEN 2 WHEN 0 THEN 1 ELSE 0 END)::timestamp + a.at_time::time) AT TIME ZONE tz AS starts_at
    FROM (SELECT d0 + a.day_offset AS d) dd
  ) st
  ON CONFLICT DO NOTHING;

  -- 6. Lista de espera.
  INSERT INTO public.waitlist_entries (organization_id, lead_id, service_id, service_name, professional_id, professional_name, preference, status, created_by, created_at)
  SELECT org, l.id, w.service_id, w.service_name, w.professional_id, w.professional_name, w.preference, 'waiting', owner_a, now() - make_interval(hours => w.hours)
  FROM (VALUES
    (11, 'demo-avaliacao', 'Avaliação inicial', NULL, NULL, 'Fim de tarde, presencial', 2),
    (10, 'demo-infantil', 'Psicoterapia infantil', 'demo-camila', 'Camila Torres', 'Manhãs, com a Camila', 30),
    (7,  'demo-casal', 'Terapia de casal', 'demo-helena', 'Helena Duarte', 'Depois das 18h', 50)
  ) AS w(n, service_id, service_name, professional_id, professional_name, preference, hours)
  JOIN demo_leads l ON l.n = w.n;

  -- 7. Tarefas da equipe.
  INSERT INTO public.activities (organization_id, title, description, type, status, priority, "dueDate", "dueTime", "assignedTo", lead_id, source, related_to, created_by, created_at, updated_at)
  SELECT org, t.title, t.description, t.type, t.status, t.priority, d0 + t.due, t.due_time::time,
    (CASE t.owner WHEN 'a' THEN owner_a ELSE owner_b END)::text, l.id, 'manual', '{"demo": true}'::jsonb, owner_a, now() - interval '1 day', now() - interval '1 hour'
  FROM (VALUES
    (12,   'Ligar para confirmar a avaliação de amanhã', NULL, 'call', 'pending', 'high', 0, '16:00', 'b'),
    (18,   'Enviar recibo de novembro', 'Reembolso do convênio.', 'task', 'completed', 'medium', 0, NULL, 'b'),
    (5,    'Responder sobre Unimed e reembolso', NULL, 'call', 'pending', 'high', 0, '14:00', 'a'),
    (16,   'Remarcar a sessão de hoje', 'Oferecer 17h com a Helena.', 'task', 'pending', 'high', 0, NULL, 'a'),
    (11,   'Oferecer encaixe da lista de espera', NULL, 'task', 'pending', 'medium', 1, NULL, 'a'),
    (22,   'Retomar contato de reativação', 'Autorizou contato em dezembro.', 'call', 'pending', 'medium', -1, NULL, 'b'),
    (2,    'Enviar orientações da avaliação neuropsicológica', NULL, 'task', 'pending', 'low', 2, NULL, 'b'),
    (NULL, 'Conferir presenças das sessões de amanhã', NULL, 'task', 'pending', 'medium', 0, '17:30', 'b'),
    (13,   'Enviar ficha de anamnese', NULL, 'task', 'completed', 'medium', -1, NULL, 'a'),
    (18,   'Retomar contato após a falta', NULL, 'call', 'pending', 'high', -3, NULL, 'a')
  ) AS t(n, title, description, type, status, priority, due, due_time, owner)
  LEFT JOIN demo_leads l ON l.n = t.n;

  -- 8. Temperatura e etiquetas (só quando o banco já tem essas colunas).
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public' AND table_name = 'leads' AND column_name = 'tags') THEN
    EXECUTE $q$
      UPDATE public.leads l SET temperature = v.temperature, tags = v.tags
      FROM (VALUES
        (1, 'hot', ARRAY['Online']), (2, 'warm', ARRAY['Neuropsicologia']), (3, 'warm', ARRAY['Casal', 'Sábado']),
        (4, 'cold', ARRAY['Infantil']), (5, 'hot', ARRAY['Convênio']), (6, 'hot', ARRAY['Presencial']),
        (7, 'warm', ARRAY['Casal', 'Indicação']), (8, 'warm', ARRAY['Infantil', 'Neuropsicologia']), (9, 'hot', ARRAY['Particular', 'Presencial']),
        (10, 'warm', ARRAY['Infantil']), (11, 'hot', ARRAY['Particular', 'Indicação']), (12, 'hot', ARRAY['Online']),
        (13, 'hot', ARRAY['Particular']), (14, 'warm', ARRAY['Neuropsicologia']), (15, 'hot', ARRAY['Presencial']),
        (16, NULL, ARRAY['Particular', 'Semanal']), (17, NULL, ARRAY['Convênio', 'Semanal']), (18, NULL, ARRAY['Reembolso', 'Semanal']),
        (19, NULL, ARRAY['Particular', 'Semanal']), (20, NULL, ARRAY['Online', 'Semanal']), (21, NULL, ARRAY['Alta']),
        (22, 'warm', ARRAY['Retorno']), (23, 'cold', ARRAY['Horário']), (24, 'cold', ARRAY['Convênio'])
      ) AS v(n, temperature, tags)
      WHERE l.organization_id = $1 AND l.external_ref = 'demo:clinic:' || v.n
    $q$ USING org;
  END IF;
  -- 9. Base de conhecimento do assistente (fictícia, marcada com "demo": true).
  --    Só grava se a clínica ainda não salvou a própria configuração; depois que a
  --    equipe salva pela tela, a marca some e a remoção não apaga o que ela fez.
  INSERT INTO public.app_settings (organization_id, key, value, updated_at)
  VALUES (org, 'service_agent', $kb${
    "demo": true,
    "assistantName": "Assistente virtual",
    "tone": "welcoming",
    "greeting": "Olá! Sou o assistente virtual da Clínica Winnicott. Posso tirar dúvidas e ajudar a marcar o seu atendimento.",
    "privacyNotice": "Seus dados são usados só para o seu atendimento, conforme a LGPD. Por aqui, não é preciso contar detalhes de saúde: isso fica para a conversa com o profissional.",
    "about": "A Clínica Winnicott é uma clínica de psicologia e neuropsicologia em São Paulo. Atende crianças, adolescentes, adultos e casais, presencialmente e on-line. Equipe: Helena Duarte (psicóloga, adultos e casais), Rafael Moreira (neuropsicólogo, avaliações neuropsicológicas) e Camila Torres (psicóloga infantil e de adolescentes). O primeiro passo costuma ser a avaliação inicial, em que o profissional entende a demanda e indica o atendimento mais adequado.",
    "services": [
      {"name": "Avaliação inicial", "details": "Primeira conversa de 50 minutos para entender a demanda e indicar o atendimento. Presencial ou on-line. R$ 200,00."},
      {"name": "Psicoterapia individual (adultos e adolescentes)", "details": "Sessões semanais de 50 minutos, presenciais ou on-line. R$ 180,00 por sessão."},
      {"name": "Psicoterapia infantil", "details": "Sessões de 50 minutos para crianças a partir de 3 anos, com encontros periódicos com os responsáveis. R$ 180,00 por sessão."},
      {"name": "Terapia de casal", "details": "Sessões de 80 minutos, presenciais ou on-line. R$ 280,00 por sessão."},
      {"name": "Avaliação neuropsicológica", "details": "Para crianças a partir de 6 anos, adolescentes e adultos (por exemplo, suspeita de TDAH, dificuldades de aprendizagem ou de memória). Entrevista inicial, de 4 a 6 sessões de testes e devolutiva com laudo. O laudo fica pronto em até 15 dias úteis após a última sessão. R$ 2.400,00 no total, em até 4 vezes no cartão."}
    ],
    "units": [
      {"name": "Unidade Vila Mariana", "address": "Rua Exemplo, 123, Vila Mariana, São Paulo (endereço de demonstração)", "modality": "both", "hours": "Segunda a sexta, das 8h às 20h; sábado, das 8h às 12h"},
      {"name": "Atendimento on-line", "address": "", "modality": "online", "hours": "Nos mesmos horários da clínica, por videochamada"}
    ],
    "insurance": [],
    "teamHours": "Segunda a sexta, das 8h às 20h, e sábado, das 8h às 12h",
    "pricePolicy": "inform",
    "faq": [
      {"question": "Vocês atendem por convênio?", "answer": "O atendimento é particular. Emitimos recibo e nota fiscal para você pedir reembolso ao seu plano; muitos planos (como Unimed, Bradesco Saúde e SulAmérica) reembolsam parte do valor, conforme o contrato. Vale confirmar com o seu plano."},
      {"question": "Quais são as formas de pagamento?", "answer": "Pix, cartão de débito e de crédito. A avaliação neuropsicológica pode ser parcelada em até 4 vezes no cartão. As sessões de psicoterapia são pagas por sessão ou por mês."},
      {"question": "Como funciona o atendimento on-line?", "answer": "É feito por videochamada, com o mesmo profissional e a mesma duração do presencial. Você recebe o link antes da sessão. Basta um lugar reservado e boa conexão."},
      {"question": "Quanto tempo leva para sair o laudo da avaliação neuropsicológica?", "answer": "O laudo fica pronto em até 15 dias úteis após a última sessão de testes e é entregue na sessão de devolutiva, em que o neuropsicólogo explica os resultados."},
      {"question": "Quantas sessões tem a avaliação neuropsicológica?", "answer": "Em geral, uma entrevista inicial, de 4 a 6 sessões de testes e a devolutiva. O número exato de sessões de testes depende da idade e do motivo da avaliação."},
      {"question": "O que preciso levar na avaliação neuropsicológica?", "answer": "Documento com foto, óculos ou aparelho auditivo se usar, e, se tiver, relatórios médicos, exames e laudos anteriores. Para crianças e adolescentes, também o boletim escolar ou relatórios da escola."},
      {"question": "A partir de que idade vocês atendem?", "answer": "Psicoterapia infantil a partir de 3 anos e avaliação neuropsicológica a partir de 6 anos. Atendemos também adolescentes, adultos e casais."},
      {"question": "Como funciona a primeira consulta?", "answer": "É a avaliação inicial: uma conversa de 50 minutos para entender o que você procura e indicar o atendimento e o profissional mais adequados. Pode ser presencial ou on-line."},
      {"question": "E se eu precisar cancelar ou remarcar?", "answer": "Avise com pelo menos 24 horas de antecedência para remarcar sem custo. Cancelamentos com menos de 24 horas podem ser cobrados."},
      {"question": "O atendimento é sigiloso?", "answer": "Sim. Tudo o que é conversado com o profissional é sigiloso, conforme o Código de Ética do psicólogo e a LGPD."},
      {"question": "Vocês emitem declaração de comparecimento?", "answer": "Sim, a equipe emite declaração de comparecimento quando você pedir."}
    ],
    "handoffTopics": [
      "Pedido para falar com uma pessoa",
      "Reclamação ou insatisfação",
      "Dúvidas sobre o resultado de um laudo",
      "Pedido de relatório, declaração ou documento",
      "Negociação de valores ou descontos"
    ],
    "healthMode": true
  }$kb$::jsonb, now())
  ON CONFLICT (organization_id, key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()
   WHERE public.app_settings.value->>'demo' = 'true';

  DELETE FROM public.service_agent_documents WHERE organization_id = org AND file_name LIKE 'demo-%';
  INSERT INTO public.service_agent_documents (organization_id, title, source, file_name, content, char_count, enabled, created_by)
  SELECT org, v.title, 'text', v.file_name, v.content, char_length(v.content), true, owner_a
  FROM (VALUES (
    'Guia da avaliação neuropsicológica (demonstração)',
    'demo-guia-avaliacao-neuropsicologica',
    $doc$Guia da avaliação neuropsicológica da Clínica Winnicott (conteúdo de demonstração)

Para quem é
Crianças a partir de 6 anos, adolescentes e adultos. Os motivos mais comuns são suspeita de TDAH, dificuldades de aprendizagem, de atenção ou de memória, e acompanhamento depois de alguma condição neurológica. O pedido médico não é obrigatório, mas ajuda.

Como funciona
1. Entrevista inicial (cerca de 60 minutos): o neuropsicólogo conversa com a pessoa (e com os responsáveis, no caso de crianças) sobre a história e o motivo da avaliação.
2. Sessões de testes: em geral de 4 a 6 sessões de cerca de 90 minutos, uma ou duas por semana. Os testes avaliam atenção, memória, linguagem, raciocínio e funções executivas.
3. Devolutiva: em até 15 dias úteis após a última sessão, o neuropsicólogo explica os resultados e entrega o laudo com as orientações.

Duração total
Em média de 4 a 6 semanas, do primeiro encontro à devolutiva.

Como se preparar
Dormir bem na noite anterior, fazer uma refeição leve antes e manter os remédios de uso contínuo, salvo orientação médica diferente. Trazer óculos ou aparelho auditivo, se usar.

O que trazer
Documento com foto, relatórios médicos, exames e laudos anteriores, se tiver. Para crianças e adolescentes, boletins e relatórios da escola.

Valores e pagamento
R$ 2.400,00 no total, em até 4 vezes no cartão, ou à vista por Pix. A clínica emite nota fiscal para pedido de reembolso ao plano de saúde.

Atendimento on-line
A entrevista inicial e a devolutiva podem ser on-line. As sessões de testes são presenciais.$doc$
  )) AS v(title, file_name, content);
END $$;
