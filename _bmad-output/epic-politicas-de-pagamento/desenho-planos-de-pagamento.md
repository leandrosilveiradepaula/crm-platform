# Desenho: planos de pagamento configuráveis

Status: regra aprovada pelo proprietário em 19/12/2026. Desenho técnico proposto, ainda não aprovado. Onde houver conflito, este documento substitui o épico e as histórias (REQ-02, REQ-05, REQ-12).

## Regra aprovada

- A clínica cadastra quantos planos quiser. Todos têm o mesmo peso; nenhum é especial.
- Cada paciente tem o seu plano. Sem plano, a ficha não mostra nada de plano.

| Campo do plano | Opções |
|---|---|
| Nome | Livre |
| Quando cobrar | No agendamento, após cada consulta ou periodicamente |
| Se periódico, a cada | Um número de dias, semanas, meses ou consultas |
| Dia da cobrança | Dia da semana ou do mês, quando fizer sentido |
| O que cobrar | Só aquela consulta ou tudo em aberto |
| Vencimento | No mesmo dia ou alguns dias depois |

- Ficha: escolhe o plano, mostra a regra e a próxima cobrança, permite ajustar o dia só daquele paciente (se o plano tiver dia) e registrar a autorização de WhatsApp em qualquer plano.
- Cobrança: uma só tela, para todos os planos.

## Diferença para o sistema atual

| Hoje | Precisa |
|---|---|
| Quatro gatilhos fixos; semanal desabilitado | Momento + unidade + intervalo |
| Sem prazo de vencimento no plano | Dias até o vencimento |
| Dia por paciente só no mensal | Dia por paciente em qualquer plano com dia |
| Autorização de WhatsApp aparece como "cobranças mensais" | Autorização de cobrança, em qualquer plano |
| Banco só permite cobrança para plano mensal (`guard_payment_policy_charge`, `lock_monthly_balance`, `patient_monthly_policy_day`) | Elegibilidade pelo plano do paciente |
| Vencimento e repetição calculados por mês | Ciclo calculado pela regra do plano |

Nenhuma organização ativou políticas no banco hospedado (conferido em 19/12/2026), então o modelo pode mudar sem converter planos existentes.

## Entregas

1. **Cadastro e ficha.** Migration nova (`20270110`) em `payment_policies`: unidade, intervalo, dias até o vencimento. Editor e ficha genéricos. Crítica (migration).
2. **Cobrança para qualquer plano.** Elegibilidade, ciclo e vencimento pela regra do plano; inclui a seleção e a substituição da história 2. Crítica (dinheiro).
3. **Envio por WhatsApp para qualquer plano.**

Os nomes `monthly_*` já existentes no banco ficam; renomear não muda comportamento e aumenta o risco. A emissão automática continua desligada. Não ativar as políticas antes da entrega 2.

## A confirmar

- Plano periódico: a contagem começa no dia em que o paciente recebe o plano.
- "A cada N consultas" conta só consultas cobráveis (regra A1).
- Mês mais curto: vale o último dia (já decidido para o mensal; passa a valer para todos).
