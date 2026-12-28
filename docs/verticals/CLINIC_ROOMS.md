# Salas das unidades

A agenda depende das salas: um atendimento presencial na clínica ocupa uma sala durante todo o horário.

- **Cadastro** (Configurações → Agenda → Unidades): cada unidade tem suas salas, com nome, serviços atendidos (nenhum marcado = todos) e ativa/inativa (em manutenção, some da agenda e mantém o histórico). Em Profissionais, a **sala preferida** (uma por unidade). Ficam em `scheduling.rooms` e em `preferredRoomIds` dos profissionais.
- **Regra:** o horário só é oferecido se o profissional **e** uma sala elegível da unidade estiverem livres. Online e consultório do profissional não usam sala (`needsRoom`). Unidade sem salas cadastradas não é limitada. Profissional que só atende online nunca precisa de sala.
- **Escolha:** automática (primeiras as salas preferidas do profissional, depois a primeira livre) ou manual ao agendar (Recepção). Sem sala livre, o agendamento presencial é recusado, com a orientação de escolher online, consultório ou outro horário. A Recepção vê o horário marcado "Sem sala: só online ou no consultório"; o assistente e as remarcações automáticas só veem horários com sala.
- **Troca:** na agenda, o card do atendimento tem "Sala" para trocar (só salas livres, ativas e do serviço).
- **Horário fixo semanal:** cada data tenta a sala da série e, se ocupada, outra livre; sem nenhuma, a data não é marcada e fica para a equipe.
- **Banco:** `appointments.room_id` e `appointment_series.room_id` (migration `20270130000000`); índice único impede duas sessões confirmadas começando juntas na mesma sala. A sobreposição de horários diferentes é conferida pelo serviço antes de gravar.
- **Horários por local:** a clínica tem a grade de atendimento na clínica e uma grade do consultório do profissional (`settings.placeHours.office`; vazio segue o horário da clínica). **O horário online é só de cada profissional** (`placeHours.online` do profissional, aba Horários): sem horário online cadastrado, ele não atende online. No consultório, cada profissional pode ter a sua grade (vazio segue a da clínica). Os horários livres saem da grade do local escolhido; a Recepção escolhe o local antes dos horários. Salas só entram no local "Clínica". Profissional que não atende presencial só tem horários online.
- **Assistente de IA:** as ferramentas de buscar e agendar têm `modalidade` (presencial, padrão, ou online). O assistente pergunta a preferência e só oferece online para quem tem horário online **e** idade mínima online preenchida (aba O que atende, bloco Presencial e online); ele confirma a idade do paciente antes. O fluxo de triagem usa as mesmas regras.
- **Remarcação:** a nova sessão recebe uma sala livre do novo horário.

## Paciente novo: rodízio e antecedência

- **Quem é novo:** o paciente sem nenhuma sessão que não esteja cancelada. Retorno e remarcação ficam fora das regras abaixo.
- **Antecedência:** paciente novo usa `newPatientNoticeHours` (padrão 48 h, horas corridas); retorno e remarcação usam `minNoticeHours` (padrão 2 h). O `book` repete a conferência, então um horário oferecido antes e agora perto demais é recusado.
- **Rodízio:** a lista do paciente novo (assistente, triagem e Recepção) tem um horário de cada profissional qualificado, na ordem de quem recebeu paciente novo há mais tempo, repetindo até `offerSize` (padrão 6). Só entram horários até `rotationWindowDays` (padrão 7) depois do primeiro horário livre; se faltarem, os mais cedo completam.
- **A vez:** vem das sessões (a primeira sessão de cada paciente é a vez de quem a recebeu). Quem apareceu na lista e não foi escolhido mantém a posição; quem nunca recebeu vem antes de todos. Não há tabela nova.
- **Profissional pedido:** quando se escolhe um profissional, a lista mostra todos os horários dele, sem rodízio, mas a antecedência de paciente novo continua valendo.
- **Limite:** o histórico lido para calcular a vez é o das últimas 5.000 sessões da organização.
