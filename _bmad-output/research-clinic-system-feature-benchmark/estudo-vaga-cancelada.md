# Estudo: como oferecer uma vaga cancelada

30/12/2026. Só estudo: nada disto foi implementado.

## Recomendação

Começar com **oferta disparada pela Recepção, para até 3 pessoas da lista, com resposta por botão no WhatsApp; a primeira que aceitar fica com a vaga**. O envio automático fica para uma segunda fase, opcional, depois de ver quantas vagas a clínica de fato libera e preenche.

Motivos: a Recepção conhece casos que a fila não mostra (quem precisa antes, quem não deve receber mensagem); o custo e o incômodo ficam sob controle; não depende de rotina rodando a cada poucos minutos, que hoje não está garantida.

## Como é hoje

- Ao cancelar ou remarcar um horário futuro (pela equipe ou pelo assistente), o CRM cria **uma tarefa** "Oferecer a vaga" para o primeiro da lista que cabe no horário (`WaitlistOfferService`).
- A Agenda mostra a lista por ordem de chegada, com o primeiro horário livre da semana que serve para cada pessoa.

O que falta:

- Se o primeiro não responde, nada passa para o segundo.
- Horário liberado por falta de pagamento e datas canceladas ao encerrar um horário fixo não geram a tarefa.
- A preferência da pessoa é texto livre ("manhãs"): o sistema não consegue usá-la para escolher a quem oferecer.
- Só vale quando a **agenda oficial é a do CRM**. Com o Clínica Total, o cancelamento acontece lá e o CRM não é avisado.

## Como outros fazem

| Sistema | Quem dispara | Para quantos | Quem leva | Detalhes |
| --- | --- | --- | --- | --- |
| Jane [1][2][3] | Automático (opcional) ou a equipe | Todos os que se encaixam (sem limite citado) | O primeiro que agendar | Espera antes de enviar: 15 min se faltam menos de 24 h, 2 h se faltam mais; período de exclusividade para a lista |
| SimplePractice [4] | A equipe ("Fill Slot") | Até 3 | O primeiro que aceitar, já agendado | Não oferece a menos de 2 h do horário |

O anúncio de outono de 2026 da SimplePractice fala em oferta "automática" à lista [5], sem detalhes. As linhas do SimplePractice em [4] vieram do resumo de busca: a página recusou a leitura direta.

## Opções

| | A. Um toque, pela Recepção | B. Fila automática | C. Grupo automático |
| --- | --- | --- | --- |
| Como | Sistema sugere até 3; a Recepção confirma o envio | Oferece ao 1º, espera o prazo, passa ao 2º | Oferece a todos ou a N assim que a vaga abre |
| Preenche | Depende de alguém ver o aviso | Devagar | Mais rápido |
| Justiça | A equipe decide | Respeita a ordem | Ganha quem olha o celular primeiro |
| Mensagens por vaga | 1 a 3 | 1 por tentativa | Várias |
| Depende de | Nada novo | Rotina frequente | Regras de silêncio e limite |

## Regras que qualquer opção precisa cumprir

**WhatsApp**

- Dentro de 24 h da última mensagem do paciente: texto livre, contando nas 1.000 gratuitas do mês [6].
- Fora disso: só modelo aprovado. A Meta trata como **marketing** um aviso parecido ("achamos um carro que atende à sua busca salva") [7]; um aviso de vaga provavelmente cairá em marketing. A regra não cita lista de espera.
- Preço por mensagem de marketing no Brasil: cerca de R$ 0,32, contra menos de US$ 0,01 para utilidade [8][9]. São fontes de terceiros; confirmar na tabela da Meta. Exemplo: 20 vagas por mês, 3 convites cada, todos fora da janela: cerca de R$ 19 por mês.

**Paciente**

- Consentimento próprio ao entrar na lista ("quero receber aviso de vaga pelo WhatsApp").
- A mensagem não diz quem cancelou nem o motivo, e evita citar especialidade: aparece na tela bloqueada do celular.
- Nada entre 20h e 7h.
- Quem recusa ou ignora continua na lista, sem perder o lugar.

**Agenda**

- O horário **não fica reservado** durante a oferta; a marcação confere de novo, e o banco já impede dois agendamentos no mesmo horário e profissional. Quem chegar depois recebe "essa vaga já foi preenchida".
- Antecedência mínima: hoje paciente novo exige 48 h e retorno, 2 h. A oferta deve seguir a mesma regra, salvo decisão sua.
- Vaga de uma data cancelada de horário fixo é oferecida só para aquele dia.
- Pagamento antecipado e limite do plano valem como em qualquer marcação.

## Como ficaria a fase 1

1. A vaga abre (cancelamento, remarcação, falta de pagamento ou fim de horário fixo).
2. A Recepção recebe um alerta "Vaga aberta: quinta, 15h" na central.
3. Ao abrir, vê quem se encaixa, por ordem de chegada, filtrado por dias e períodos informados.
4. Marca até 3 e toca em "Oferecer".
5. O paciente toca em "Quero este horário" (no canal não oficial, responde SIM).
6. O primeiro é agendado; a Recepção é avisada; os outros são informados se responderem.

Trabalho: preferência estruturada (dias e períodos) e consentimento na lista; registro das ofertas; envio e leitura da resposta; alerta. Porte médio. O botão e o modelo só podem ser testados de verdade com o número aprovado pela Meta.

## O que decidir

1. A Recepção dispara (recomendado) ou o sistema envia sozinho?
2. Quantas pessoas por vez: 1, até 3 (recomendado) ou todas?
3. O "quero" agenda direto (recomendado) ou a Recepção confirma?
4. A antecedência de 48 h para paciente novo vale também aqui?
5. A ordem é só a de chegada, ou a equipe pode marcar alguém como prioridade?
6. Aceita o custo de mensagem de marketing fora da janela?

## Fontes

Acessadas em 30/12/2026.

1. [Jane, configurar avisos da lista de espera](https://jane.app/guide/setting-up-your-wait-list-notifications)
2. [Jane, avisos automáticos](https://jane.app/guide/using-automatic-wait-list-notifications)
3. [Jane, o que o paciente vê](https://jane.app/guide/wait-list-notifications-client-experience)
4. [SimplePractice, remarcar consultas canceladas](https://support.simplepractice.com/hc/en-us/articles/47599595474829-Rescheduling-canceled-appointments)
5. [SimplePractice, lançamento de outono de 2026](https://www.simplepractice.com/events/simplepractice-autumn-release-2026/)
6. [Meta, preços](https://developers.facebook.com/documentation/business-messaging/whatsapp/pricing)
7. [Meta, categorias de modelo](https://developers.facebook.com/documentation/business-messaging/whatsapp/templates/template-categorization)
8. [Invent, preços no Brasil](https://www.useinvent.com/whatsapp-pricing/brazil)
9. [Whautomate, preços no Brasil](https://whautomate.com/whatsapp-business-api-pricing-brazil)
