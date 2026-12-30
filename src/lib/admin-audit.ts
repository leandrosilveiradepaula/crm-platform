import { createAdminClient } from './supabase/admin';
import { requirePermission } from './server-authorization';
import type { Permission } from '@/types/auth';

/** Only reviewed literal actions may create privileged audit intent records. */
const ADMIN_EVENT_PERMISSIONS = {
  'users.update_role': 'settings:manage_users',
  'users.update': 'settings:manage_users',
  'users.archive': 'settings:manage_users',
  'users.invite': 'settings:manage_users',
  'users.invite_revoke': 'settings:manage_users',
  'users.password_link': 'settings:manage_users',
  'users.reactivate': 'settings:manage_users',
  'mfa.policy': 'settings:manage_organization',
  'organization.save': 'settings:manage_organization',
  'vocabulary.save': 'settings:manage_organization',
  'workspace.save': 'settings:manage_organization',
  'pipeline.save': 'settings:configure_pipeline',
  'lead_funnel.save': 'settings:configure_pipeline',
  'lead_inactivity.run': 'settings:configure_pipeline',
  'service_agent.save': 'settings:manage_organization',
  'service_agent.documents.manage': 'settings:manage_organization',
  'service_agent.llm.manage': 'settings:manage_organization',
  'service_agent.test': 'settings:manage_organization',
  'service_flows.save': 'settings:manage_organization',
  'leads.data_export': 'leads:delete',
  'leads.data_erase': 'leads:delete',
  'leads.guardian_erase': 'leads:delete',
  'scheduling.save': 'settings:manage_organization',
  'scheduling.agent_can_book': 'settings:manage_organization',
  'payment.save': 'settings:manage_organization',
  'owner_dashboard.tv_link.create': 'settings:manage_organization',
  'owner_dashboard.tv_link.remove': 'settings:manage_organization',
  'session_notes.save': 'settings:manage_organization',
  'patient_survey.save': 'settings:manage_organization',
  'agenda_alerts.save': 'settings:manage_organization',
  'agenda_alerts.trigger': 'settings:manage_organization',
  'alert_center.save': 'settings:manage_organization',
  'alert_rules.save': 'settings:manage_organization',
  'alert_rules.delete': 'settings:manage_organization',
  'patient_survey.summary': 'settings:manage_organization',
  'service_inbox.save': 'settings:manage_organization',
  'scheduling.reminders.run': 'settings:manage_organization',
  'scheduling.clinica_total.manage': 'settings:manage_organization',
  'scheduling.professional_profile.save': 'settings:manage_organization',
  'channels.whatsapp.manage': 'integrations:manage',
  'channels.whatsapp.simulate': 'integrations:manage',
  'channels.webchat.manage': 'integrations:manage',
  'integrations.toggle': 'integrations:manage',
  'integrations.apikey.create': 'integrations:manage',
  'integrations.apikey.revoke': 'integrations:manage',
  'integrations.apikey.delete': 'integrations:manage',
  'integrations.webhook.create': 'integrations:manage',
  'integrations.webhook.delete': 'integrations:manage',
  'products.pricelist.update': 'products:edit',
  'products.pricelist.delete': 'products:delete',
} as const satisfies Record<string, Permission>;

export type AdminAuditEvent = keyof typeof ADMIN_EVENT_PERMISSIONS;

/**
 * Fail closed BEFORE privileged writes if we cannot durably record the
 * authorized attempt. No caller-provided actor, tenant, IP or payload is
 * accepted. Do not confuse an attempt with confirmation of mutation success.
 */
export async function requireAuditedAdminAction(event: AdminAuditEvent) {
  if (!Object.prototype.hasOwnProperty.call(ADMIN_EVENT_PERMISSIONS, event)) {
    throw new Error('Forbidden: unrecognized administrative action');
  }
  const context = await requirePermission(ADMIN_EVENT_PERMISSIONS[event]);
  const db = createAdminClient();
  const { error } = await db.from('audit_logs').insert({
    user_name: context.userId,
    organization_id: context.organizationId,
    action: 'admin.' + event + '.authorized_attempt',
    details: 'Administrative action authorized at server boundary; outcome not asserted',
    category: 'security',
  });
  if (error) throw new Error('Forbidden: administrative audit is unavailable');
  return context;
}
