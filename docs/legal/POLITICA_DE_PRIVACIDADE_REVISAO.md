# Revisão da política de privacidade pública (`/privacidade`)

> Minuta para revisão de advogado. Não é parecer jurídico. O texto publicado **não foi alterado**. Ver [README](README.md).

A página existe em `src/app/privacidade/page.tsx` (atualizada em 8/12/2026) e foi feita para a Meta aceitar o aplicativo do WhatsApp. Ela diz que a clínica é a controladora, o que está certo para o modelo de SaaS. Hoje é um texto único para todas as clínicas.

## O que falta ou está genérico

| Ponto | Situação | Sugestão |
| --- | --- | --- |
| Identificação da clínica | Texto fala "a clínica com quem você conversa", sem nome, CNPJ nem contato | Cada clínica ter o próprio texto ou campos preenchidos com nome, CNPJ e canal do encarregado (art. 9º, VI e VII). **Decisão:** página única da plataforma com o papel de operadora, mais um aviso da clínica |
| Papel da plataforma | Não diz que a plataforma é operadora | Acrescentar quem opera o sistema e que atua só por instrução da clínica |
| Bases legais | Não cita | Para dado de saúde: tutela da saúde (art. 11, II, "f"), consentimento, obrigação legal. **O advogado define o texto** |
| Encarregado | Não aparece | Nome e e-mail do encarregado da clínica (art. 41, §1º) |
| Suboperadores e fora do Brasil | Cita "WhatsApp (Meta), hospedagem, banco e IA" sem nomes ou países | Listar fornecedores por função e dizer que alguns tratam dados fora do Brasil (art. 33). Lista do Anexo III do [contrato de operador](CONTRATO_DE_OPERADOR_DE_DADOS.md) |
| Menores | Não cita | Dizer que dados de crianças e adolescentes são tratados com consentimento de um dos pais ou responsável (art. 14) |
| Responsável financeiro | Não cita | Dizer que o responsável pelo pagamento tem dados tratados para a cobrança, com consentimento próprio |
| Assistente virtual | Diz que "pode" responder primeiro e que passa para a equipe | Dizer que respostas automáticas não substituem orientação profissional e que a pessoa pode pedir atendimento humano |
| Prazos de guarda | "Pelo tempo necessário" | Citar os prazos da [política de retenção](POLITICA_DE_RETENCAO.md) depois de decididos |
| Direitos | Cita acesso, correção, exclusão, parar mensagens, 15 dias | Completar com os direitos do art. 18 (portabilidade, informação sobre compartilhamento, revogação de consentimento, oposição) e dizer a quem pedir |
| Reclamação | Não cita | Informar o direito de reclamar à ANPD |
| Cookies e rastreamento | Não cita | Dizer o que o site usa. O sistema usa cookie de sessão necessário; o chat do site tem sua chave. **Confirmar** se há outros |
| Data e versão | "8 de dezembro de 2026" | Guardar versões e data de cada alteração |

## Texto proposto (rascunho para o advogado)

> **Quem trata os dados.** O atendimento é feito pela [clínica], CNPJ [ ], que decide como seus dados são usados (controladora). O sistema que ela usa é operado por [plataforma], CNPJ [ ], que só trata os dados por instrução da clínica (operadora). Encarregado de dados da clínica: [nome, e-mail].
>
> **Quais dados.** Nome, telefone, data de nascimento, CPF quando necessário, dados do plano de saúde, mensagens, áudios, imagens e comprovantes que você enviar, histórico de consultas e informações de saúde registradas pelos profissionais. Para crianças e adolescentes, o tratamento é feito com o consentimento de um dos pais ou do responsável. Para cobrança, tratamos também dados do responsável pelo pagamento.
>
> **Para que e com que base.** Prestar o atendimento e a cobrança (execução do contrato e tutela da saúde), cumprir obrigações legais, e, quando for o caso, com o seu consentimento, que você pode revogar. [Bases definidas pelo advogado.]
>
> **Assistente virtual.** Parte das mensagens pode ser respondida primeiro por um assistente virtual, que não substitui orientação de profissional de saúde. Você pode pedir a qualquer momento para falar com uma pessoa.
>
> **Com quem compartilhamos.** Com os fornecedores necessários: hospedagem e banco de dados (Brasil), WhatsApp/Meta, serviços de inteligência artificial e transcrição de áudio, [outros]. Alguns tratam dados fora do Brasil, com as garantias da lei. Não vendemos dados nem os usamos para publicidade.
>
> **Por quanto tempo.** [Prazos da política de retenção.]
>
> **Seus direitos.** Pedir confirmação do tratamento, acesso, correção, anonimização ou eliminação, portabilidade, informação sobre com quem compartilhamos, e revogar consentimento. Peça pela conversa do WhatsApp, na recepção ou por [e-mail do encarregado]. Respondemos em até 15 dias. Você também pode reclamar à Autoridade Nacional de Proteção de Dados.
>
> **Cookies.** Usamos apenas o cookie necessário para manter você conectado no sistema. [Confirmar o chat do site.]
>
> Versão [ ], atualizada em [data].
