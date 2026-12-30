# Plano de resposta a incidentes de segurança (minuta)

> Minuta interna da plataforma. Não é parecer jurídico. Prazos e conteúdos de comunicação precisam do advogado. Ver [README](README.md). O sistema atende **uma clínica por vez hoje**; o plano vale para várias.

Incidente = acesso, perda, alteração ou divulgação indevida de dados pessoais, ou suspeita razoável disso (chave vazada, conta invadida, falha que mostra dado de uma clínica a outra, banco exposto, dispositivo perdido com acesso).

## 1. Quem faz o quê

| Papel | Quem | O que faz |
| --- | --- | --- |
| Responsável pelo incidente | [proprietário/operador] | Decide, coordena, registra |
| Encarregado de dados (plataforma) | [nome, e-mail] | Avalia o dano aos titulares e conduz a comunicação |
| Contato da clínica afetada | [nome do contrato] | Recebe a comunicação e decide sobre ANPD e titulares |
| Advogado | [nome] | Revisa a comunicação e os prazos |

## 2. Resposta, em ordem

1. **Registrar na hora** (data e hora, quem percebeu, o que viu, sem copiar dados pessoais para o registro). Abrir um arquivo de incidente fora do repositório.
2. **Conter.** Escolher o menor passo que para o dano:
   - Conta ou sessão invadida: link de nova senha para a pessoa (`reset-link`), que encerra as sessões antigas; remover as duas etapas só depois de conferir quem pede (`mfa-reset`).
   - Clínica sob risco: `suspend --org <id>` (impede login; os dados ficam).
   - Chave de integração vazada: o cliente gera outra no fornecedor (Meta, IA) e cola de novo; se for a chave de cifra da plataforma, seguir a troca de chave em [OPERATIONS_RUNBOOKS.md](../OPERATIONS_RUNBOOKS.md), seção 6.
   - Chave de serviço do banco ou segredo da sessão vazados: gerar nova no Supabase/Vercel e trocar nas variáveis (isso derruba todas as sessões; avisar as clínicas).
   - Falha no código que expõe dado: corrigir e implantar; se não for rápido, retirar a rota ou suspender o recurso.
3. **Preservar evidências:** exportar os registros de auditoria do período, os logs da Vercel e do Supabase (a retenção deles é curta; copiar logo) e o registro de execução das rotinas (`ops-status`). Não apagar nada que ajude a explicar o caso.
4. **Avaliar** em até 24 horas: quais clínicas, quais categorias de dados (há dado de saúde?), quantos titulares, se os dados estavam protegidos (cifrados) e se há risco ou dano relevante. Na dúvida, tratar como relevante.
5. **Comunicar a clínica** (controladora) **sem demora e em até [3 dias úteis] da ciência**, por e-mail e telefone ao contato do contrato, com o modelo da seção 3. **[Confirmar]** o prazo.
6. **A clínica decide** comunicar a ANPD e os titulares (art. 48). A plataforma fornece os fatos, ajuda a redigir e entrega as evidências.
7. **Corrigir a causa** e registrar o que mudou (teste, configuração, procedimento).
8. **Encerrar** com relatório curto: linha do tempo, causa, impacto, medidas, o que muda daqui para frente. Guardar por [ ] anos.

## 3. Modelo de comunicação à clínica

> Assunto: Incidente de segurança que pode afetar dados de [clínica]
>
> Em [data/hora] identificamos [o que aconteceu, em termos objetivos]. Os dados envolvidos podem incluir [categorias]. Estimamos [número ou "ainda não sabemos"] titulares. Tomamos as seguintes medidas: [lista]. Riscos que vemos: [lista]. Recomendamos que a clínica [ações]. Voltaremos a falar em [prazo] com novas informações. Contato direto: [nome, telefone, e-mail].

Não incluir dados pessoais de pacientes nessa mensagem.

## 4. O que a plataforma consegue apurar hoje

- Quem fez ação administrativa ou financeira e quando (`audit_logs`), eventos de verificação em duas etapas, de plano e de resgate (`organization_events`), tentativas de acesso bloqueadas (só contagem por hash, 2 dias), execução das rotinas (30 dias).
- **Não consegue apurar:** leitura de prontuário por usuário (o sistema registra ações que mudam dados, não toda leitura), nem o acesso do operador direto ao banco (ver pendência do contrato de operador, item 4). Sem backup automático, não há como voltar a um estado anterior depois de um dano.

## 5. Exercício

Antes da comercialização, ensaiar por escrito um caso (por exemplo: "chave de serviço do banco vazou") do passo 1 ao 8, e registrar o tempo gasto e o que faltou.
