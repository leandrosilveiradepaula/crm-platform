# Contrato de operador de dados (minuta, LGPD art. 39)

> Minuta para revisão de advogado. Não é parecer jurídico. Campos `[ ... ]` são preenchidos antes da assinatura; notas **[Confirmar]** são checagens pendentes. Os fatos técnicos dos anexos foram conferidos no código e no banco em 30/12/2026. Ver [README](README.md).

## Partes e papéis

**CONTROLADORA:** [clínica], CNPJ [ ] (a "CLÍNICA"). Decide finalidades e meios do tratamento dos dados de seus pacientes, responsáveis financeiros, profissionais e usuários.
**OPERADORA:** [razão social], CNPJ [ ] (a "PLATAFORMA"). Trata dados pessoais em nome da CLÍNICA, só para prestar o serviço do [contrato de uso](TERMOS_DE_USO_E_CONTRATO.md).
**Encarregados (art. 41):** CLÍNICA [nome e e-mail]; PLATAFORMA [nome e e-mail].

Este contrato integra o contrato de uso e prevalece sobre ele em matéria de proteção de dados.

## 1. Objeto, duração e natureza do tratamento

1.1. Armazenar, organizar, consultar, transmitir e eliminar dados pessoais inseridos pela CLÍNICA ou coletados em seu nome (agenda, ficha do paciente, anotações de atendimento, conversas de WhatsApp e chat do site, cobranças e conferência de extrato, convênios), inclusive por meio de assistente virtual configurado pela CLÍNICA.
1.2. Duração: a do contrato de uso, mais o prazo de devolução e eliminação do item 9.
1.3. Categorias de dados, titulares e finalidades: **Anexo I**.

## 2. Instruções

2.1. A PLATAFORMA trata os dados **somente** conforme as instruções documentadas da CLÍNICA: este contrato, as configurações feitas no sistema e pedidos escritos.
2.2. A PLATAFORMA avisa a CLÍNICA se considerar que uma instrução viola a lei.
2.3. Não usa os dados para finalidade própria, não os vende, não os usa para publicidade e não os usa para treinar modelos. **[Confirmar]** com as condições de cada provedor de IA (ver Anexo III).

## 3. Dados sensíveis

3.1. A CLÍNICA trata dados de saúde (art. 5º, II, e art. 11), inclusive de crianças e adolescentes e de pessoas atendidas em saúde mental. Cabe à CLÍNICA definir a base legal e colher consentimentos específicos quando exigidos (por exemplo, para o responsável financeiro e para atendimento remoto).
3.2. A PLATAFORMA aplica as medidas reforçadas do Anexo II e restringe o acesso interno ao mínimo necessário.

## 4. Confidencialidade

Quem da PLATAFORMA pode acessar dados de uma clínica (operação, suporte, desenvolvimento) assina dever de sigilo. O acesso a dados reais é feito só para atender chamado da CLÍNICA, investigar incidente ou cumprir a lei, e é registrado. **[Confirmar]** A plataforma só tem acesso técnico irrestrito pelo operador (chave de serviço do banco); definir quem pode usá-la e como o uso é registrado antes da comercialização.

## 5. Segurança

5.1. A PLATAFORMA adota as medidas do **Anexo II** e as mantém compatíveis com o risco.
5.2. Mudança que reduza o nível de proteção só ocorre com aviso prévio à CLÍNICA.

## 6. Suboperadores

6.1. A CLÍNICA autoriza de forma geral os suboperadores do **Anexo III**. A PLATAFORMA avisa a CLÍNICA com [ ] dias de antecedência de inclusão ou troca; a CLÍNICA pode se opor de forma fundamentada, e então as partes buscam alternativa ou a CLÍNICA pode rescindir sem multa.
6.2. A PLATAFORMA exige dos suboperadores obrigações equivalentes e responde por eles perante a CLÍNICA, nos limites do contrato de uso.
6.3. Quando a CLÍNICA conecta serviço próprio (chave de IA, número de WhatsApp Business, e-mail), a relação com esse provedor é da CLÍNICA; a PLATAFORMA apenas transmite os dados conforme a configuração.

## 7. Transferência internacional (art. 33)

7.1. Banco de dados e funções do sistema ficam no Brasil (região de São Paulo). Meta (WhatsApp) e os provedores de IA e transcrição escolhidos podem tratar dados fora do Brasil. **[Confirmar]** Mecanismo do art. 33 de cada fluxo (cláusulas-padrão, país com nível adequado, consentimento) e quem o formaliza.
7.2. A CLÍNICA decide se usa assistente virtual, transcrição de áudio e WhatsApp; sem ativar esses recursos, o fluxo para fora do Brasil não ocorre.

## 8. Direitos dos titulares e apoio

8.1. A CLÍNICA atende os titulares. Se um titular procurar a PLATAFORMA, ela o encaminha à CLÍNICA em [ ] dias úteis, sem responder sobre o mérito.
8.2. A PLATAFORMA ajuda a CLÍNICA a cumprir pedidos de acesso, correção, portabilidade, eliminação e oposição, em [ ] dias úteis. O sistema já oferece à CLÍNICA: exportação e eliminação dos dados de um paciente, registro de consentimentos e cópia dos dados da clínica (exportação por tabela, pedida ao operador).
8.3. Eliminação de dado que a CLÍNICA deva guardar por lei (prontuário, registros fiscais) não é feita sem decisão da CLÍNICA.

## 9. Fim do contrato: devolução e eliminação

9.1. Ao término, a PLATAFORMA entrega a exportação (JSON por tabela, sem credenciais) e, à parte, os arquivos do armazenamento, e depois elimina os dados, conforme o item 8 do contrato de uso e a [política de retenção](POLITICA_DE_RETENCAO.md).
9.2. Cópias de segurança são eliminadas no ciclo normal, em até [ ] dias. Dado que a lei obrigue a PLATAFORMA a guardar é mantido isolado, pelo prazo da lei.
9.3. A PLATAFORMA confirma a eliminação por escrito.

## 10. Incidentes (art. 48)

10.1. Incidente de segurança com risco ou dano relevante aos titulares: a PLATAFORMA comunica a CLÍNICA em até **[3 dias úteis]** da ciência, com o que se sabe: natureza dos dados, titulares envolvidos, medidas tomadas, riscos e o que a CLÍNICA deve fazer. **[Confirmar]** o prazo contra a regulamentação da ANPD em vigor.
10.2. A comunicação à ANPD e aos titulares é da CLÍNICA, como controladora, com apoio da PLATAFORMA. Procedimento interno: [plano de incidentes](PLANO_DE_INCIDENTES.md).

## 11. Auditoria

A CLÍNICA pode pedir, uma vez por ano e com [ ] dias de aviso, informações e evidências do cumprimento deste contrato (relatórios, resultados de testes, lista de suboperadores). Auditoria presencial ou por terceiro depende de acordo sobre sigilo e custos. **[Confirmar]**

## 12. Responsabilidade

Cada parte responde nos termos do art. 42 da LGPD e do item 10 do contrato de uso. A PLATAFORMA responde solidariamente apenas quando descumprir a lei ou as instruções lícitas da CLÍNICA (art. 42, §1º, I).

Local e data: [ ]

______________________  ______________________
PLATAFORMA              CLÍNICA

---

## Anexo I — Dados, titulares e finalidades

| Titulares | Categorias de dados | Finalidade (por instrução da CLÍNICA) |
| --- | --- | --- |
| Pacientes (inclusive menores) | Identificação e contato; data de nascimento; CPF; plano de saúde (carteirinha, validade, guias); responsável; histórico de consultas, presença, faltas e cancelamentos; anotações de atendimento (dado de saúde); respostas de pesquisa de satisfação | Agenda, atendimento, cobrança, convênio |
| Responsáveis financeiros | Nome, CPF, contato, consentimento próprio | Cobrança em nome do paciente |
| Conversas | Mensagens de texto, imagens, áudios e transcrições trocados pelo WhatsApp e pelo chat do site; comprovantes de pagamento | Atendimento, confirmação e conferência de pagamento |
| Pagamentos | Cobranças Pix, extrato bancário importado (OFX) com nome e valor de quem pagou, malotes de convênio, repasses | Cobrança e conferência |
| Profissionais e equipe | Nome, e-mail, perfil de acesso, vínculo com a agenda, valores de repasse, notas fiscais | Acesso, agenda e repasse |
| Usuários do sistema | E-mail, nome, perfil, registros de acesso e de ações (auditoria), verificação em duas etapas | Autenticação e segurança |

Dados de saúde: anotações e conversas podem conter dado sensível. Ficam restritos por perfil: o administrador lê tudo; o gerente só as listadas; o profissional, as próprias. **[Confirmar]** com a CLÍNICA as categorias que ela de fato registra.

## Anexo II — Medidas de segurança

**Implementadas (conferidas em 30/12/2026):**

- **Separação entre clínicas:** toda tabela tem controle de linha (RLS) ligado e nenhum acesso para os papéis públicos do banco; o aplicativo acessa o banco só pelo servidor, e cada consulta cita a organização. Um teste automatizado percorre todas as consultas do servidor e falha se alguma não cita a organização. O banco de produção hoje tem uma única organização; o ensaio com duas organizações reais ainda não foi feito.
- **Controle de acesso:** perfis (administrador, gerente, recepção, terapeuta, profissional, financeiro) aplicados no servidor, não só nas telas; usuário arquivado perde o acesso na hora; sessão de 12 horas.
- **Autenticação:** senha com regras do provedor; limite de tentativas por e-mail e por endereço; links de nova senha de uso único, 24 horas; verificação em duas etapas (aplicativo autenticador), opcional e exigível pela clínica.
- **Criptografia:** tráfego por HTTPS com HSTS; credenciais de integração (WhatsApp, IA, Clínica Total) e segredos da verificação em duas etapas guardados cifrados (AES-256-GCM) com chave separada do banco; senhas dos usuários do sistema ficam com o provedor de autenticação, nunca em texto. **Exceção:** a senha do portal do plano de saúde de cada paciente (usada pela recepção) é guardada em texto, por decisão do proprietário de 24/12/2026, protegida só pelo controle de acesso; fica fora da exportação. **[Confirmar]** com o advogado se isso é aceitável como está ou se deve voltar a ser cifrada.
- **Auditoria:** ações administrativas e financeiras gravam quem fez, quando e em que organização.
- **Suspensão, plano e limites** por organização; exportação dos dados da organização sem credenciais.
- **Registro operacional:** execução de rotinas agendadas e verificação de disponibilidade.
- **Desenvolvimento:** revisão e testes automáticos em cada alteração, varredura de dependências e de segredos, mudanças de banco só por migration versionada.

**A implementar até a comercialização (hoje ausentes):**

- Cópia de segurança automática e recuperação testada (hospedagem gratuita não oferece).
- Ambiente de homologação separado da produção.
- Plano de hospedagem com uso comercial e proteção contra senha vazada ligada.
- Política escrita de acesso do operador a dados reais e registro desse acesso.
- Rotação periódica da chave de cifra (hoje há roteiro manual) e decisão sobre cifrar de novo a senha do portal do plano de saúde.
- Teste de isolamento com duas organizações reais.

## Anexo III — Suboperadores

| Suboperador | Função | Dados | Local |
| --- | --- | --- | --- |
| Supabase | Banco de dados, autenticação, armazenamento de arquivos | Todos os dados do sistema | Região de São Paulo (sa-east-1) |
| Vercel | Hospedagem da aplicação e das rotinas agendadas | Dados em trânsito e em memória durante o processamento | Funções em São Paulo (gru1) |
| Meta Platforms (WhatsApp Business) | Envio e recebimento de mensagens | Mensagens, números de telefone, anexos | Fora do Brasil **[Confirmar]** |
| Anthropic ou OpenAI, à escolha da CLÍNICA, com chave da CLÍNICA | Assistente virtual (respostas, leitura de comprovante e de encaminhamento) | Texto e imagens da conversa necessários à resposta | Fora do Brasil **[Confirmar]** |
| OpenAI | Transcrição de áudios | Áudios de conversas | Fora do Brasil **[Confirmar]** |
| Google (Gemini) | Recursos de IA com chave da plataforma (extração e análise de documentos e textos) | Texto e documentos enviados a esses recursos | Fora do Brasil **[Confirmar]** |
| Microsoft | Conexão opcional de e-mail da CLÍNICA | Mensagens da caixa conectada | **[Confirmar]** |
| Evolution API (se usada pela CLÍNICA) | Conexão alternativa com WhatsApp, hospedada pela própria CLÍNICA | Mensagens | A critério da CLÍNICA |

**[Confirmar]** Quais desses recursos entram no escopo da clínica na comercialização (alguns vêm do CRM comercial de origem) e, para os que ficarem, as condições de cada fornecedor sobre retenção e treinamento de modelos.
