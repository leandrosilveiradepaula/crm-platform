# Documentos jurídicos da plataforma (minutas)

Escritos em 30/12/2026 (passo 5 da [prontidão para SaaS](../../_bmad-output/research-saas-readiness/research-saas-readiness.md)).

**Isto não é parecer jurídico.** São minutas de trabalho feitas por quem conhece o sistema, para um advogado revisar, ajustar e assinar. Cada fato técnico citado vem do código e do banco na data acima; cada cláusula e cada prazo legal é uma proposta e vem marcado para confirmação. Campos entre colchetes (`[ ... ]`) são preenchidos pelo proprietário. Nada aqui foi publicado no sistema.

| Documento | Para quê | Quem assina |
| --- | --- | --- |
| [TERMOS_DE_USO_E_CONTRATO.md](TERMOS_DE_USO_E_CONTRATO.md) | Contrato de uso do sistema entre a operadora da plataforma e cada clínica | Operadora e clínica |
| [CONTRATO_DE_OPERADOR_DE_DADOS.md](CONTRATO_DE_OPERADOR_DE_DADOS.md) | LGPD: a clínica é controladora, a plataforma é operadora; anexos com dados, medidas técnicas e suboperadores | Operadora e clínica |
| [POLITICA_DE_PRIVACIDADE_REVISAO.md](POLITICA_DE_PRIVACIDADE_REVISAO.md) | Revisão da página pública `/privacidade` e texto proposto | Revisão do advogado |
| [POLITICA_DE_RETENCAO.md](POLITICA_DE_RETENCAO.md) | Quanto tempo cada tipo de dado fica, o que o sistema já apaga sozinho e o que depende de decisão | Decisão do proprietário com o advogado |
| [PLANO_DE_INCIDENTES.md](PLANO_DE_INCIDENTES.md) | O que fazer quando houver vazamento ou acesso indevido (LGPD art. 48) | Operadora |

## Perguntas para o advogado (as mais importantes)

1. **Quem é a contratada?** Pessoa jurídica que vende o sistema: razão social, CNPJ, endereço, encarregado de dados. Hoje não está definida.
2. **Prontuário e retenção:** por quanto tempo a plataforma pode manter dados de uma clínica que cancelou, e o que a clínica deve exportar antes. A Lei 13.787/2018 e a regulamentação dos conselhos de classe (psicologia, medicina) mudam o prazo; a clínica tem psiquiatra e psicólogos.
3. **Dado de saúde e consentimento:** base legal de cada tratamento na visão da clínica (tutela da saúde, art. 11, II, "f"; consentimento; obrigação legal) e o que a plataforma pode fazer por conta própria (nada além das instruções da clínica).
4. **Transferência internacional:** WhatsApp (Meta) e provedores de IA (Anthropic, OpenAI, Google) tratam dados fora do Brasil. Confirmar o mecanismo do art. 33 e quem o contrata (a plataforma ou a clínica, que cola a própria chave de IA).
5. **Responsabilidade pela IA:** o assistente virtual responde pacientes. Limitar o que a plataforma garante (sem diagnóstico, sem conduta clínica) e o que a clínica deve supervisionar.
6. **Limitação de responsabilidade e seguro:** teto de indenização, cláusula de caso fortuito (hospedagem de terceiros), necessidade de seguro de responsabilidade civil/cibernético.
7. **Menores e responsável financeiro:** o sistema registra pacientes menores e um responsável por paciente; confirmar o texto de consentimento e quem responde.
8. **Prazo de comunicação de incidente:** o texto usa "3 dias úteis" entre operadora e clínica; confirmar contra a regulamentação da ANPD em vigor.

## O que ainda falta fora destes arquivos

- Publicar termos e política no sistema (rota pública) depois da revisão; hoje só existe `/privacidade`.
- Aceite dos termos no cadastro: o sistema não registra aceite. Enquanto as clínicas forem contratadas por assinatura do contrato, o aceite é o contrato assinado.
- Nomear o encarregado (DPO) da plataforma e da clínica.
