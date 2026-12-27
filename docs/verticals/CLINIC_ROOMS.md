# Salas das unidades

A agenda depende das salas: um atendimento presencial na clínica ocupa uma sala durante todo o horário.

- **Cadastro** (Configurações → Agenda → Unidades): cada unidade tem suas salas, com nome, serviços atendidos (nenhum marcado = todos) e ativa/inativa (em manutenção, some da agenda e mantém o histórico). Em Profissionais, a **sala preferida** (uma por unidade). Ficam em `scheduling.rooms` e em `preferredRoomIds` dos profissionais.
- **Regra:** o horário só é oferecido se o profissional **e** uma sala elegível da unidade estiverem livres. Online e consultório do profissional não usam sala (`needsRoom`). Unidade sem salas cadastradas não é limitada. Profissional que só atende online nunca precisa de sala.
- **Escolha:** automática (primeiras as salas preferidas do profissional, depois a primeira livre) ou manual ao agendar (Recepção). Sem sala livre, o agendamento presencial é recusado, com a orientação de escolher online, consultório ou outro horário. A Recepção vê o horário marcado "Sem sala: só online ou no consultório"; o assistente e as remarcações automáticas só veem horários com sala.
- **Troca:** na agenda, o card do atendimento tem "Sala" para trocar (só salas livres, ativas e do serviço).
- **Horário fixo semanal:** cada data tenta a sala da série e, se ocupada, outra livre; sem nenhuma, a data não é marcada e fica para a equipe.
- **Banco:** `appointments.room_id` e `appointment_series.room_id` (migration `20270130000000`); índice único impede duas sessões confirmadas começando juntas na mesma sala. A sobreposição de horários diferentes é conferida pelo serviço antes de gravar.
- **Horários por local:** a clínica tem uma grade de horários para atendimento na clínica, outra para online e outra para o consultório do profissional (`settings.placeHours`; vazio segue o horário da clínica). Cada profissional pode ter as suas (`placeHours` do profissional; vazio segue a grade da clínica daquele local). Os horários livres saem da grade do local escolhido; a Recepção escolhe o local antes dos horários. Salas só entram no local "Clínica". Profissional que não atende presencial só tem horários online.
- **Remarcação:** a nova sessão recebe uma sala livre do novo horário.
