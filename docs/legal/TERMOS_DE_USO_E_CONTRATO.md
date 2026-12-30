# Contrato de uso do sistema (minuta)

> Minuta para revisão de advogado. Não é parecer jurídico. Campos `[ ... ]` são preenchidos antes da assinatura; notas **[Confirmar]** são decisões ou checagens pendentes. Ver [README](README.md).

**Só assinar com uma clínica real depois de:** backup automático e planos de hospedagem que permitam uso comercial ([OPERATIONS_RUNBOOKS.md](../OPERATIONS_RUNBOOKS.md), seção 5), contrato de operador de dados revisado e política de privacidade revisada. Hoje o sistema roda em hospedagem gratuita, sem backup automático e sem licença comercial; este texto descreve o serviço **como ele deve estar na comercialização**.

## Partes

**CONTRATADA:** [razão social], CNPJ [ ], sede [ ], representada por [ ], e-mail do encarregado de dados [ ].
**CONTRATANTE:** [razão social da clínica], CNPJ [ ], endereço [ ], representada por [ ], e-mail do responsável pelo contrato [ ].

## 1. Objeto

1.1. Licença de uso, não exclusiva e intransferível, do sistema [nome do produto] (o "Sistema"), um software em nuvem para gestão de clínica: agenda, pacientes e prontuário de atendimento, comunicação por WhatsApp e chat do site, assistente virtual, financeiro (cobrança por Pix, conferência de extrato, convênios, repasses) e relatórios.
1.2. O Sistema é oferecido a cada clínica em um ambiente lógico separado por organização. A CONTRATANTE usa apenas os dados da própria organização.
1.3. O Sistema é ferramenta de gestão. Não presta serviço de saúde, não faz diagnóstico, não substitui julgamento profissional e não garante resultado clínico ou financeiro.

## 2. Plano, limites e período de teste

2.1. O plano contratado e seus limites constam do Anexo I: pessoas ativas, mensagens de WhatsApp por mês e usos de IA por mês. Limite em branco significa sem limite.
2.2. Ao atingir um limite, a ação correspondente é recusada com aviso ao usuário (convite de nova pessoa, envio de mensagem, uso de IA). Mensagens simuladas e o chat do site não contam como WhatsApp. O mês de contagem é o de `America/Sao_Paulo`.
2.3. Período de teste: [ ] dias, com os limites do plano de teste. Terminado o teste sem contratação, o acesso é encerrado; os dados ficam disponíveis para exportação por [ ] dias (item 8).
2.4. Valores, forma e data de pagamento: Anexo I. **[Confirmar]** O Sistema não cobra por si: a CONTRATADA registra o plano e o período e emite a cobrança por fora.
2.5. Alteração de limites ou preço: aviso com [ ] dias de antecedência.

## 3. Obrigações da CONTRATADA

3.1. Manter o Sistema disponível com esforço razoável, com meta de disponibilidade de [ ]% ao mês, excluídas manutenções avisadas e falhas de terceiros (hospedagem, WhatsApp/Meta, provedores de IA). **[Confirmar]** Não oferecer números que a hospedagem contratada não sustenta.
3.2. Aplicar as medidas de segurança do Anexo II do [Contrato de Operador de Dados](CONTRATO_DE_OPERADOR_DE_DADOS.md) e comunicar incidentes conforme o [plano de incidentes](PLANO_DE_INCIDENTES.md).
3.3. Fazer cópia de segurança dos dados [frequência] e ensaiar a restauração [frequência]. **[Confirmar]** Prometer só o que o plano de hospedagem contratado entrega.
3.4. Suporte: [canais e horário]. Resposta inicial em [ ] horas úteis.
3.5. Entregar à CONTRATANTE, ao fim do contrato, a exportação dos dados (item 8).

## 4. Obrigações da CONTRATANTE

4.1. Ser a **controladora** dos dados de pacientes e usuários: definir finalidades e bases legais, informar os titulares, colher consentimentos quando necessários, atender pedidos de titulares (a CONTRATADA ajuda conforme o contrato de operador).
4.2. Manter usuários identificados, não compartilhar senhas e ativar a verificação em duas etapas (o Sistema permite exigi-la de todos). Responde pelo que for feito com credenciais de seus usuários.
4.3. Usar o assistente virtual e as respostas automáticas **sob supervisão da clínica**: configurar o assistente, revisar conversas encaminhadas e não deixar que ele decida conduta clínica. A clínica escolhe o provedor de IA e informa a própria chave quando o recurso exigir.
4.4. Cumprir as regras profissionais aplicáveis (CFM, CFP e outras), incluindo guarda de prontuário, sigilo e consentimento para atendimento remoto. **[Confirmar]** quais cláusulas o advogado quer sobre teleconsulta e receituário.
4.5. Manter a conexão com o WhatsApp Business e a conta da Meta em conformidade com as regras da Meta. O bloqueio de um número pela Meta não é falha da CONTRATADA.
4.6. Não usar o Sistema para atividade ilícita, envio de mensagem não solicitada em massa, tentativa de acesso a dados de outra organização, engenharia reversa ou sobrecarga intencional.

## 5. Dados

5.1. Os dados inseridos pela CONTRATANTE continuam sendo dela. A CONTRATADA os trata somente para prestar o serviço e conforme instruções da CONTRATANTE, nos termos do Contrato de Operador de Dados (Anexo III), que integra este contrato.
5.2. Dados agregados e sem identificação sobre o uso técnico do Sistema (contagens, desempenho, erros) podem ser usados para operar e melhorar o serviço. Dados de pacientes **não** são usados para treinar modelos nem para publicidade. **[Confirmar]** com os termos de cada provedor de IA escolhido.

## 6. Serviços de terceiros

6.1. O Sistema depende de fornecedores: hospedagem e banco de dados, WhatsApp (Meta), provedores de IA escolhidos pela CONTRATANTE e provedores de transcrição, e, se conectado, e-mail (Microsoft). A lista e os países constam do Anexo III do contrato de operador.
6.2. Falhas, mudanças de preço ou de regras desses fornecedores não são responsabilidade da CONTRATADA, que avisará a CONTRATANTE assim que souber e buscará alternativa razoável.
6.3. Custos de WhatsApp (conversas faturadas pela Meta) e de IA com chave própria da CONTRATANTE são dela, direto com o fornecedor. **[Confirmar]** o que o plano inclui.

## 7. Suspensão

7.1. A CONTRATADA pode suspender o acesso, com aviso prévio de [ ] dias quando possível, por: atraso superior a [ ] dias, uso que viole o item 4.6, risco à segurança do Sistema ou de outras clínicas, ordem de autoridade.
7.2. A suspensão impede o login e as ações dos usuários; os dados são preservados. Rotinas automáticas da CONTRATANTE (lembretes, alertas) podem continuar até a suspensão ser tratada no sistema. **[Confirmar]** Hoje uma clínica suspensa ainda recebe mensagens disparadas por rotinas agendadas; corrigir antes da comercialização ou descrever aqui.
7.3. O acesso é restabelecido em até [ ] horas úteis após a causa ser sanada.

## 8. Encerramento, exportação e eliminação

8.1. A CONTRATANTE pode cancelar com aviso de [ ] dias. A CONTRATADA pode rescindir por inadimplemento não sanado em [ ] dias ou descumprimento grave.
8.2. Cancelada a assinatura, o acesso é encerrado. Os dados ficam preservados por [ ] dias para a CONTRATANTE pedir a exportação.
8.3. **Exportação:** a CONTRATADA entrega, em formato aberto (um arquivo JSON por tabela, com manifesto de contagens), todos os dados da organização, **exceto** credenciais e segredos (chaves de integração, tokens, senhas). **Arquivos guardados no armazenamento** (anexos, comprovantes, áudios) são entregues à parte. **[Confirmar]** Hoje a exportação é pedida ao operador, não feita pela clínica.
8.4. **Eliminação:** passado o prazo do item 8.2, e respeitados os prazos legais de guarda que recaem sobre a CONTRATANTE, a CONTRATADA elimina os dados da organização e confirma por escrito. Cópias de segurança são eliminadas no ciclo normal, em até [ ] dias. A eliminação é um procedimento manual conferido pelo proprietário da plataforma, descrito no [procedimento de exportação e exclusão](../ORGANIZATION_DATA_EXPORT_AND_ERASURE.md), e só ocorre depois de a CONTRATANTE confirmar o recebimento da exportação.
8.5. A obrigação de guarda de prontuário é da CONTRATANTE. **[Confirmar]** Se a CONTRATADA guardará cópia além do contrato, por quanto tempo e a que custo.

## 9. Propriedade intelectual

O Sistema, seu código, marca e documentação pertencem à CONTRATADA. A CONTRATANTE recebe apenas a licença do item 1.1 e mantém a titularidade de seus dados e conteúdos (inclusive modelos de mensagens, textos e logotipo que inserir).

## 10. Responsabilidade

10.1. A CONTRATADA responde por danos diretos comprovados causados por falha do Sistema ou descumprimento deste contrato, limitados a [ ] vezes o valor pago nos últimos 12 meses. Não responde por lucros cessantes, danos indiretos, nem por decisões profissionais tomadas com base no Sistema ou nas respostas do assistente virtual.
10.2. O limite do item 10.1 não vale para dolo, para violação das obrigações de confidencialidade e proteção de dados na extensão que a lei não permita limitar. **[Confirmar]** com o advogado e com o seguro contratado.
10.3. Nenhuma das partes responde por caso fortuito ou força maior, incluindo falhas gerais de energia, de internet e de fornecedores de nuvem.

## 11. Confidencialidade

As partes mantêm sigilo sobre informações não públicas da outra. O sigilo dos dados de pacientes segue o Contrato de Operador de Dados e as normas profissionais.

## 12. Disposições gerais

12.1. Vigência: [ ] meses, renovada automaticamente por períodos iguais, salvo aviso em contrário com [ ] dias.
12.2. Mudanças neste contrato: por escrito, com aviso prévio de [ ] dias; mudança exigida por lei vale na data indicada.
12.3. Foro: [comarca]. Lei brasileira.
12.4. Assinatura eletrônica com valor de original.

Local e data: [ ]

______________________  ______________________
CONTRATADA              CONTRATANTE

## Anexo I — Plano e valores

| Item | Valor |
| --- | --- |
| Plano | [código e nome do plano] |
| Pessoas ativas (limite) | [ ou sem limite] |
| Mensagens de WhatsApp por mês | [ ou sem limite] |
| Usos de IA por mês | [ ou sem limite] |
| Período de teste | [ ] dias |
| Mensalidade, vencimento e forma de pagamento | [ ] |
| Reajuste | [ ] |

## Anexo II — Níveis de serviço

[Disponibilidade, janela de manutenção, tempo de resposta do suporte, tempo máximo para restaurar de cópia de segurança, e o que conta como indisponibilidade.]

## Anexo III — Contrato de Operador de Dados

Ver [CONTRATO_DE_OPERADOR_DE_DADOS.md](CONTRATO_DE_OPERADOR_DE_DADOS.md).
