# Anotações de atendimento por áudio

Pedido do proprietário (03/12/2026): depois de cada atendimento, ou no fim do dia, o profissional grava um áudio e manda pelo WhatsApp da clínica contando como foi o atendimento de um paciente. O CRM transcreve e guarda o texto na ficha do paciente.

## Como funciona

1. **Quem manda.** O telefone de quem escreve é comparado com o WhatsApp dos profissionais em Configurações → Agenda → Profissionais. Um áudio de profissional vira anotação de atendimento antes do caminho "Equipe" do PR #28; texto de profissional continua indo para a atendente como antes.
2. **A conversa não mostra o conteúdo.** A conversa do profissional (fila Equipe) só ganha a linha "Áudio de X recebido como anotação de atendimento". O texto e o áudio vão para a ficha. Ninguém da equipe é chamado.
3. **Áudio guardado.** O arquivo vai para o bucket privado `session-audio` (sem políticas; só o servidor lê e gera link de 2 minutos depois de conferir a permissão).
4. **Transcrição.** Com a chave da OpenAI salva em Agente IA → Conexão (`gpt-transcribe`, com `gpt-4o-transcribe` como alternativa quando a conta não tem o primeiro), em português. Nenhum nome de paciente ou contato é enviado como dica de grafia (30/12/2026, guia do CFP sobre IA); nomes ditos no próprio áudio continuam indo no áudio. Sem chave da OpenAI, o áudio é salvo sem texto e a ficha avisa.
5. **Paciente.** Candidatos: pacientes com consulta confirmada com aquele profissional hoje (fuso da agenda), depois os demais pacientes dele (último ano). Salva direto quando um nome se destaca (paciente de hoje pelo primeiro nome, ou outro paciente pelo nome completo) ou quando nenhum nome foi falado e só houve um paciente no dia. Caso contrário pergunta ao profissional no WhatsApp com lista numerada; ele responde número, nome ou 0 para descartar. Depois de salvar, o profissional recebe a confirmação com o nome e pode responder CORRIGIR em até 6 horas.
6. **Ficha.** Seção "Anotações de atendimento" com data, profissional, texto e botão "Ouvir áudio original".

## Quem lê (dado de saúde, LGPD)

- Administradores.
- Usuários marcados em Configurações → Agenda → Anotações de atendimento.
- O próprio profissional, só as anotações dele, quando um administrador liga o cadastro do profissional ao usuário dele no CRM (Configurações → Agenda → Anotações de atendimento → Usuário de cada profissional). O telefone do perfil não dá acesso: qualquer usuário pode digitá-lo.
- Mais ninguém: a seção nem aparece. Cada leitura e cada áudio aberto ficam na auditoria (`clinical.session_notes.view` / `.audio`).
- Exportação LGPD inclui as anotações; a exclusão LGPD **mantém** as anotações e os áudios (registro clínico do profissional), ligados ao cadastro anonimizado. O Terapeuta lê o histórico dos próprios pacientes e suas anotações em "Minha agenda" (botão "Histórico do paciente", com auditoria).
- Áudios pendentes sem resposta por 72 horas são descartados (com o arquivo) pela rotina diária das 9h.

## Simulador

Configurações → Canais → "Simular áudio de um profissional": gravar pelo microfone, enviar arquivo (até 4 MB) ou escrever o que seria falado (sem transcrição). As perguntas do CRM aparecem na conversa simulada do profissional, na central, onde se responde "Como o contato".

## Quando o WhatsApp oficial for conectado

O webhook já guarda o id da mídia dos áudios, responde à Meta na hora e baixa o arquivo depois (`after`, até 60 s), com o token do número. Nada mais a configurar.

## Limites conhecidos

- Um áudio = um paciente. Áudio do fim do dia falando de vários pacientes vai para um só (ou o profissional é perguntado).
- Se a função for interrompida antes de terminar (tempo máximo), o áudio fica sem resposta e é descartado em 72 horas; o profissional pode mandar de novo.
- A identificação é por nome falado e agenda, sem IA de linguagem: apelidos que não aparecem no cadastro levam à pergunta.
