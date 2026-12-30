# Política de retenção e eliminação (minuta)

> Minuta para decisão do proprietário com o advogado. Não é parecer jurídico. Os prazos legais citados são os que conheço e precisam ser confirmados; a coluna "Hoje o sistema faz" foi conferida no código em 30/12/2026. Ver [README](README.md).

Regra de partida: **os dados da clínica são da clínica** (a plataforma é operadora). A plataforma não decide sozinha apagar ou guardar dado de paciente; ela guarda pelo tempo do contrato e depois devolve e elimina conforme o [contrato de operador de dados](CONTRATO_DE_OPERADOR_DE_DADOS.md).

## 1. Dados da clínica

| Tipo de dado | Prazo proposto | Base e dúvida para o advogado | Hoje o sistema faz |
| --- | --- | --- | --- |
| Anotações de atendimento e dados de saúde do paciente (prontuário) | Pela clínica: no mínimo 20 anos a partir do último registro | Lei 13.787/2018 (prontuário digital) e normas dos conselhos (CFM, CFP). **Confirmar** o prazo para saúde mental e o que vale quando o prontuário está em papel e em sistema | Nada apaga prontuário sozinho. A clínica pode eliminar ou exportar os dados de um paciente (ação administrativa auditada) |
| Ficha cadastral, agenda e histórico de consultas | Igual ao prontuário enquanto fizer parte dele; o restante enquanto durar a relação, mais [ ] | Execução do contrato; guarda para defesa em processo | Nada apaga sozinho |
| Registros financeiros (cobranças, Pix, extratos, malotes, repasses, notas) | 5 anos (fiscal) ou o prazo maior da lei específica | CTN e legislação tributária. **Confirmar** com o contador da clínica | Nada apaga sozinho |
| Conversas de WhatsApp e chat do site | Enquanto o atendimento durar, mais [ ] | Parte pode ser prontuário. **Confirmar** quando conversa vira prontuário | Nada apaga sozinho |
| Áudios de anotações ainda não confirmados pelo profissional | 72 horas | Minimização: não confirmado vira descartado | **Apaga sozinho**, com o arquivo, na rotina diária |
| Consentimentos e registros de LGPD | Enquanto o dado a que se referem existir, mais [ ] | Prova do cumprimento (art. 8º, §2º) | Nada apaga sozinho |
| Alertas já tratados na central | 90 dias (a clínica escolhe de 30 a 365) | Minimização | **Apaga sozinho**, por clínica |
| Registro de ações administrativas e financeiras (auditoria) | [ ] anos | Segurança e prestação de contas. **Confirmar** o prazo | Nada apaga sozinho |

## 2. Dados da operação da plataforma

| Tipo de dado | Prazo | Hoje o sistema faz |
| --- | --- | --- |
| Contadores de tentativas de acesso (guardam só um código de verificação, não o e-mail) | 2 dias | **Apaga sozinho** |
| Registro de execução das rotinas agendadas (contagens, sem dados pessoais) | 30 dias | **Apaga sozinho** |
| Links de nova senha usados ou vencidos | [ ] | Nada apaga sozinho (guardam só o hash) |
| Eventos do operador (plano, suspensão, exportação, resgate de acesso) | Enquanto durar o contrato, mais [ ] | Nada apaga sozinho |
| Dados de faturamento da própria plataforma (contratos, cobranças às clínicas) | 5 anos | Fora do sistema |

## 3. Quando a clínica cancela

1. Acesso encerrado no dia do cancelamento (`cancel`); dados preservados.
2. **Janela de devolução: [ ] dias** (proposta: 60), na qual a clínica pede a exportação (JSON por tabela, sem credenciais) e a cópia dos arquivos do armazenamento.
3. Fim da janela, ou pedido escrito da clínica antes: eliminação conforme o [procedimento](../ORGANIZATION_DATA_EXPORT_AND_ERASURE.md), **depois** de confirmado o recebimento da exportação.
4. **Exceções de guarda:** se a clínica não puder ou não quiser receber o prontuário e a lei exigir sua guarda, o advogado define se a plataforma mantém uma cópia isolada, por quanto tempo e a que custo. Sem acordo escrito, não mantém.
5. Cópias de segurança: eliminadas no ciclo normal do fornecedor, em até [ ] dias.
6. Confirmação escrita da eliminação, sem dados pessoais.

## 4. Pedido de um titular

O titular fala com a clínica (controladora). O sistema oferece à clínica a exportação e a eliminação dos dados de um paciente, e o responsável financeiro tem registro próprio de consentimento. Eliminação de dado que a lei manda guardar é recusada ou anonimizada; a decisão é da clínica e fica registrada. Prazo de resposta ao titular: 15 dias (art. 19, II) para declaração completa. **Confirmar.**

## 5. Falta fazer no sistema (depende destas decisões)

- Ferramenta de eliminação de organização (hoje só procedimento escrito; ver o procedimento).
- Rotina que elimine dado vencido conforme os prazos acima (hoje só as rotinas da coluna "Apaga sozinho").
- Exportação incluir os arquivos do armazenamento.
