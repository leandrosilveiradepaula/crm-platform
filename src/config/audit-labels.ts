/**
 * Configurações → Auditoria in plain Portuguese. The audit trail stores
 * technical codes (`admin.scheduling.save.authorized_attempt`, `profiles
 * Updated`); the screen shows what was done, in words a clinic understands.
 * The stored record never changes: this is display only.
 */

const ADMIN_EVENT_LABELS: Record<string, string> = {
    'users.update_role': 'Mudou o perfil de acesso de uma pessoa',
    'users.update': 'Mudou os dados de uma pessoa da equipe',
    'users.archive': 'Tirou o acesso de uma pessoa',
    'users.invite': 'Convidou uma pessoa para a equipe',
    'users.invite_revoke': 'Cancelou um convite',
    'users.password_link': 'Gerou um link de nova senha para uma pessoa da equipe',
    'users.reactivate': 'Devolveu o acesso de uma pessoa',
    'organization.save': 'Salvou os dados da organização',
    'vocabulary.save': 'Salvou o vocabulário',
    'workspace.save': 'Salvou o menu e a cor do sistema',
    'pipeline.save': 'Salvou as etapas de vendas',
    'lead_funnel.save': 'Salvou as etapas da jornada',
    'lead_inactivity.run': 'Aplicou a regra de quem não responde',
    'service_agent.save': 'Salvou o Agente IA',
    'service_agent.documents.manage': 'Mexeu nos documentos do Agente IA',
    'service_agent.llm.manage': 'Mexeu na conexão de IA do Agente IA',
    'service_agent.test': 'Testou o Agente IA',
    'service_flows.save': 'Salvou os fluxos de atendimento',
    'leads.data_export': 'Exportou os dados de uma pessoa (LGPD)',
    'leads.data_erase': 'Excluiu os dados de uma pessoa (LGPD)',
    'leads.guardian_erase': 'Excluiu os dados do responsável financeiro de um paciente (LGPD)',
    'scheduling.save': 'Salvou a configuração da Agenda',
    'scheduling.agent_can_book': 'Mudou se o assistente pode marcar horários',
    'payment.save': 'Salvou as regras de pagamento',
    'owner_dashboard.tv_link.create': 'Criou o link do Painel da TV',
    'owner_dashboard.tv_link.remove': 'Apagou o link do Painel da TV',
    'session_notes.save': 'Salvou as regras das anotações por áudio',
    'patient_survey.save': 'Salvou a pesquisa de satisfação',
    'agenda_alerts.save': 'Salvou os alertas da agenda no celular',
    'agenda_alerts.trigger': 'Criou o código do disparo frequente dos alertas',
    'alert_center.save': 'Salvou as regras da central de alertas',
    'alert_rules.save': 'Criou ou mudou uma regra de alerta',
    'alert_rules.delete': 'Excluiu uma regra de alerta',
    'patient_survey.summary': 'Pediu o resumo da pesquisa de satisfação',
    'service_inbox.save': 'Salvou o prazo de resposta das conversas',
    'scheduling.reminders.run': 'Enviou os lembretes de amanhã',
    'scheduling.clinica_total.manage': 'Mexeu na ligação com o Clínica Total',
    'scheduling.professional_profile.save': 'Salvou o cadastro de um profissional',
    'channels.whatsapp.manage': 'Mexeu na conexão do WhatsApp',
    'channels.whatsapp.simulate': 'Usou o simulador do WhatsApp',
    'channels.webchat.manage': 'Mexeu no chat do site',
    'integrations.toggle': 'Ligou ou desligou uma integração',
    'integrations.apikey.create': 'Criou uma chave de integração',
    'integrations.apikey.revoke': 'Desativou uma chave de integração',
    'integrations.apikey.delete': 'Apagou uma chave de integração',
    'integrations.webhook.create': 'Criou um webhook',
    'integrations.webhook.delete': 'Apagou um webhook',
    'products.pricelist.update': 'Mudou uma tabela de preços',
    'products.pricelist.delete': 'Apagou uma tabela de preços',
};

const TABLE_LABELS: Record<string, string> = {
    profiles: 'Perfil de usuário', leads: 'Pessoa da jornada', appointments: 'Horário da agenda', app_settings: 'Configuração',
    activities: 'Tarefa', organizations: 'Organização',
};
const VERB_LABELS: Record<string, string> = { updated: 'alterado', inserted: 'criado', created: 'criado', deleted: 'apagado' };

export const AUDIT_CATEGORY_LABELS: Record<string, string> = {
    security: 'Administração', auth: 'Acesso', system: 'Sistema', lead: 'Jornada', deal: 'Vendas',
};

/** What happened, in words. Unknown codes are shown as they are. */
export function describeAuditAction(action: string): string {
    const text = String(action || '').trim();
    const admin = /^admin\.(.+)\.authorized_attempt$/.exec(text);
    if (admin) return ADMIN_EVENT_LABELS[admin[1]] ?? 'Mudou uma configuração';
    const table = /^([a-z_]+)\s+(updated|inserted|created|deleted)$/i.exec(text);
    if (table) {
        const what = TABLE_LABELS[table[1].toLowerCase()] ?? 'Registro';
        return `${what} ${VERB_LABELS[table[2].toLowerCase()]}`;
    }
    return text || 'Ação';
}

/** A line under the action: the stored details, without the technical sentences. */
export function describeAuditDetails(details: string | null | undefined): string | null {
    const text = String(details || '').trim();
    if (!text) return null;
    if (/^Administrative action authorized at server boundary/i.test(text)) return null;
    if (/^Updated record ID:/i.test(text)) return null;
    return text;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The stored actor is a user id for administrative actions. */
export function isAuditUserId(value: string | null | undefined): boolean {
    return typeof value === 'string' && UUID.test(value.trim());
}

/** "0.0.0.0" and empty mean the address was not recorded. */
export function auditIp(value: string | null | undefined): string | null {
    const ip = String(value || '').trim();
    return !ip || ip === '0.0.0.0' ? null : ip;
}
