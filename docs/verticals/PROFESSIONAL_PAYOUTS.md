# Repasse dos profissionais

Fluxo mensal (decidido em 24/12/2026): fechamento → aviso no WhatsApp → nota fiscal recebida no WhatsApp → Financeiro confere e marca como paga.

- **Regras** (Financeiro → Repasses, `billing:confirm`): ligar/desligar, dia do fechamento (1 a 28), percentual padrão e percentual por profissional. Guardadas em `app_settings` (`professional_payouts`).
- **Fechamento:** cron diário `/api/cron/professional-payouts` (13:00 UTC). A partir do dia de fechamento, cria um repasse por profissional com as sessões **atendidas** do mês anterior (`attendance = attended`). Valor da sessão: o valor particular registrado em "Valor da consulta" ou, em convênio, o valor do plano (`clinic_session_price_cents`). Sessões sem valor ficam fora e aparecem como "sem valor". Repasse = percentual × base, arredondado para baixo. Os valores ficam congelados no primeiro fechamento (`professional_payouts`, único por profissional e mês).
- **Aviso:** mensagem no WhatsApp do profissional (telefone do cadastro em Agenda → Profissionais) com mês, sessões, valor e o pedido da nota em PDF ou foto. Com a linha Evolution sai sempre; com o número oficial só dentro de 24 h da última mensagem do profissional (sem modelo aprovado para este aviso; o WhatsApp oficial segue congelado). Se não sair, a tela mostra "Alerta não enviado" e há o botão "Avisar agora".
- **Nota:** o PDF/foto que o profissional enviar na conversa vira a nota do repasse mais antigo que aguarda nota (não é lido como comprovante Pix). Fica em pasta privada (`professional-invoices`); o profissional recebe a confirmação. XML não é aceito: o canal só retém PDF e imagens.
- **Pagamento:** Financeiro/Administrador vê a nota (link de 1 minuto) e marca como paga, com observação opcional. Não há integração bancária.
- **Acesso:** ver = `billing:view` (Administrador, Gerente, Financeiro); alterar = `billing:confirm` (Administrador, Financeiro). O Terapeuta não vê esta tela.
- **Migration** `20270127000000`: tabela `professional_payouts` (só o servidor acessa) e a pasta privada.
