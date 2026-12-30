'use server';

import { SubscriptionService, type SubscriptionView, type UsageView } from '@/services/SubscriptionService';
import { revalidatePath } from 'next/cache';
import { LOGO_MAX_BYTES, isAcceptedLogoDataUrl, isLogoTone } from '../../../config/brand';
import { UserService } from '@/services/UserService';
import { TeamService, type TeamOverview } from '@/services/TeamService';
import { PasswordResetService } from '@/services/PasswordResetService';
import { SettingsService, type PipelineStage } from '@/services/SettingsService';
import { PaymentService } from '@/services/PaymentService';
import { SchedulingService } from '@/services/SchedulingService';
import { legacyAgentKnowledge } from '../../../config/clinic-knowledge';
import { paymentAgentNote } from '../../../config/payment';
import { LeadInactivityService } from '@/services/LeadInactivityService';
import { ServiceAgentDocumentService } from '@/services/ServiceAgentDocumentService';
import { ServiceAgentLlmService } from '@/services/ServiceAgentLlmService';
import {
    SERVICE_AGENT_LLM_KEY_ERRORS, SERVICE_AGENT_TEST_NOTE, isServiceAgentLlmEffort, isServiceAgentLlmModel, isServiceAgentLlmProvider, looksLikeProviderKey,
    sanitizeServiceAgentTestMessages,
} from '../../../config/service-agent-llm';
import { buildServiceAgentInstructions, sanitizeServiceAgentSettings } from '../../../config/service-agent';
import { AGENT_HANDOFF_NOTE, AGENT_ONGOING_NOTE, isOngoingAgentConversation } from '../../../config/whatsapp';
// Relative import: server action tests load this module without path aliases.
import { resolveVocabulary, type BusinessVocabulary, type VocabularySettings } from '../../../config/vocabulary';
import { resolveLeadFunnel, type LeadFunnelSettings } from '../../../config/lead-funnel';
import { resolveWorkspace } from '../../../config/workspace';
import { requireSessionContext } from '@/lib/auth-server';
import { requirePermission } from '@/lib/server-authorization';
import { requireAuditedAdminAction } from '@/lib/admin-audit';

export type PlanOverview = SubscriptionView & { usage: UsageView };

// ─── USERS ──────────────────────────────────────────────────────────────────

export async function getUsers(): Promise<{ users: TeamOverview['members']; error: string | null }> {
    const { organizationId } = await requirePermission('settings:manage_users');
    try {
        return { users: (await TeamService.overview(organizationId)).members, error: null };
    } catch {
        return { users: [], error: 'Não foi possível carregar os usuários.' };
    }
}

// The older entry points below go through the same Equipe rules (TeamService):
// validated fields, no change to one's own role, never without an administrator.

export async function updateUserRole(userId: string, role: string) {
    const { organizationId, userId: actorId } = await requireAuditedAdminAction('users.update_role');
    const result = await TeamService.updateMember(organizationId, actorId, userId, { role });
    if (result.success) revalidatePath('/settings');
    return result;
}

export async function archiveUserAction(userId: string, newOwnerId?: string) {
    const { organizationId, userId: actorId } = await requireAuditedAdminAction('users.archive');
    if (actorId === userId) throw new Error('Forbidden: cannot archive your own admin identity');
    const result = await TeamService.setActive(organizationId, actorId, userId, false, newOwnerId);
    if (result.success) revalidatePath('/settings');
    return result;
}

export async function updateUserProfile(userId: string, updates: { name?: string; phone?: string; role?: string }) {
    const { organizationId, userId: actorId } = await requireAuditedAdminAction('users.update');
    const result = await TeamService.updateMember(organizationId, actorId, userId, { ...updates });
    if (result.success) revalidatePath('/settings');
    return result;
}

export async function createInvitationAction(email: string, role: string, professionalId?: string | null) {
    const { organizationId, userId } = await requireAuditedAdminAction('users.invite');
    return await TeamService.invite(organizationId, userId, { email, role, professionalId });
}

// ─── PLANO ──────────────────────────────────────────────────────────────────

/** Read-only plan and monthly use of the clinic, for the team screen. */
export async function getPlanOverview(): Promise<{ success: true; plan: PlanOverview } | { success: false; error: string }> {
    const { organizationId } = await requirePermission('settings:manage_users');
    try {
        const [subscription, usage] = await Promise.all([SubscriptionService.get(organizationId), SubscriptionService.usage(organizationId)]);
        return { success: true, plan: { ...subscription, usage } };
    } catch {
        return { success: false, error: 'Não foi possível carregar o plano agora.' };
    }
}

// ─── EQUIPE ─────────────────────────────────────────────────────────────────

/** Team screen: members, pending invitations and the Agenda's professionals. */
export async function getTeam(): Promise<{ success: true; team: TeamOverview } | { success: false; error: string }> {
    const { organizationId } = await requirePermission('settings:manage_users');
    try {
        return { success: true, team: await TeamService.overview(organizationId) };
    } catch {
        return { success: false, error: 'Não foi possível carregar a equipe.' };
    }
}

export async function updateTeamMember(userId: string, input: { name?: string; phone?: string; role?: string; professionalId?: string | null }) {
    const { organizationId, userId: actorId } = await requireAuditedAdminAction('users.update');
    const result = await TeamService.updateMember(organizationId, actorId, userId, input as Record<string, unknown>);
    if (result.success) revalidatePath('/settings');
    return result;
}

export async function setTeamMemberActive(userId: string, active: boolean, transferTo?: string | null) {
    const { organizationId, userId: actorId } = await requireAuditedAdminAction(active ? 'users.reactivate' : 'users.archive');
    const result = await TeamService.setActive(organizationId, actorId, userId, active === true, transferTo);
    if (result.success) revalidatePath('/settings');
    return result;
}

/** An administrator issues a single-use "new password" link for a person of the same company. */
export async function createPasswordLinkAction(memberId: string) {
    const { organizationId, userId } = await requireAuditedAdminAction('users.password_link');
    return await PasswordResetService.issue(organizationId, userId, memberId);
}

export async function revokeInvitationAction(invitationId: string) {
    const { organizationId } = await requireAuditedAdminAction('users.invite_revoke');
    return await TeamService.revokeInvitation(organizationId, invitationId);
}


// ─── MY PROFILE ─────────────────────────────────────────────────────────────

export async function updateMyProfile(data: { full_name?: string; phone?: string }) {
    const { userId, organizationId } = await requireSessionContext({ allowOwnAgendaOnly: true });
    const result = await UserService.updateMyProfile(userId, organizationId, data);
    if (result.success) revalidatePath('/settings');
    return result;
}

// ─── ORGANIZATION SETTINGS ───────────────────────────────────────────────────

export async function getOrgSettings() {
    const { organizationId } = await requireSessionContext();
    return await SettingsService.getOrgSettings(organizationId);
}

export async function saveOrgSettings(settings: unknown) {
    const { organizationId } = await requireAuditedAdminAction('organization.save');
    // The logo changes only through saveOrganizationLogo; a form loaded
    // before an upload must not bring the old logo back.
    const current = await SettingsService.getOrgSettings(organizationId);
    const next: Record<string, unknown> = { ...(settings && typeof settings === 'object' && !Array.isArray(settings) ? settings as Record<string, unknown> : {}) };
    delete next.logo_url;
    delete next.logo_tone;
    if (current.logo_url) next.logo_url = current.logo_url;
    if (current.logo_tone) next.logo_tone = current.logo_tone;
    const result = await SettingsService.saveOrgSettings(organizationId, next as unknown as Parameters<typeof SettingsService.saveOrgSettings>[1]);
    if (result.success) revalidatePath('/settings');
    return result;
}

/**
 * Sets or removes the organization logo shown in the menu, login and
 * documents. Admin only and audited, like the other identity settings.
 */
export async function saveOrganizationLogo(input: { dataUrl: string | null; tone?: string | null }): Promise<{ success: boolean; error?: string }> {
    const { organizationId } = await requireAuditedAdminAction('organization.save');
    const dataUrl = input?.dataUrl ?? null;
    if (dataUrl !== null && !isAcceptedLogoDataUrl(dataUrl)) {
        return { success: false, error: `Use uma imagem PNG, JPEG ou WebP de até ${Math.round(LOGO_MAX_BYTES / 1024)} KB.` };
    }
    const current = await SettingsService.getOrgSettings(organizationId);
    const next = { ...current };
    if (dataUrl) {
        next.logo_url = dataUrl;
        next.logo_tone = isLogoTone(input.tone) ? input.tone : 'dark';
    } else {
        delete next.logo_url;
        delete next.logo_tone;
    }
    const result = await SettingsService.saveOrgSettings(organizationId, next);
    if (result.success) revalidatePath('/', 'layout');
    return result;
}

// ─── BUSINESS VOCABULARY ─────────────────────────────────────────────────────

export async function getVocabularySettings() {
    const { organizationId } = await requireSessionContext();
    return await SettingsService.getVocabularySettings(organizationId);
}

export async function getOrganizationVocabulary(): Promise<BusinessVocabulary> {
    // The dashboard shell reads it for everyone, the therapist included.
    const { organizationId } = await requireSessionContext({ allowOwnAgendaOnly: true });
    return resolveVocabulary(await SettingsService.getVocabularySettings(organizationId));
}

export async function saveVocabularySettings(settings: VocabularySettings) {
    const { organizationId } = await requireAuditedAdminAction('vocabulary.save');
    const result = await SettingsService.saveVocabularySettings(organizationId, settings);
    if (result.success) revalidatePath('/', 'layout');
    return result;
}

// ─── WORKSPACE (layout and brand color) ──────────────────────────────────────

export async function getWorkspaceSettings() {
    const { organizationId } = await requireSessionContext();
    const [stored, funnel] = await Promise.all([
        SettingsService.getWorkspaceSettings(organizationId),
        SettingsService.getLeadFunnelSettings(organizationId),
    ]);
    return resolveWorkspace(stored, funnel.preset);
}

export async function saveWorkspaceSettings(settings: unknown) {
    const { organizationId } = await requireAuditedAdminAction('workspace.save');
    const result = await SettingsService.saveWorkspaceSettings(organizationId, settings);
    if (result.success) revalidatePath('/', 'layout');
    return result;
}

// ─── LEAD FUNNEL ─────────────────────────────────────────────────────────────

export async function getLeadFunnelSettings() {
    const { organizationId } = await requireSessionContext();
    return await SettingsService.getLeadFunnelSettings(organizationId);
}

export async function saveLeadFunnelSettings(settings: LeadFunnelSettings) {
    const { organizationId } = await requireAuditedAdminAction('lead_funnel.save');
    const result = await SettingsService.saveLeadFunnelSettings(organizationId, settings);
    if (result.success) {
        revalidatePath('/settings');
        revalidatePath('/leads');
    }
    return result;
}

/** Runs the "no answer" rule of the funnel now, for the caller's organization. Audited. */
export async function runLeadInactivityRule(): Promise<{ success: true; moved: number } | { success: false; error: string }> {
    const { organizationId } = await requireAuditedAdminAction('lead_inactivity.run');
    try {
        const funnel = resolveLeadFunnel(await SettingsService.getLeadFunnelSettings(organizationId));
        if (!funnel.inactivityDays) return { success: false, error: 'Ligue e salve a regra antes.' };
        const { moved } = await LeadInactivityService.run(organizationId, funnel);
        revalidatePath('/leads');
        revalidatePath('/atendimento');
        return { success: true, moved };
    } catch {
        return { success: false, error: 'Não foi possível aplicar a regra agora.' };
    }
}

// ─── VIRTUAL ASSISTANT ───────────────────────────────────────────────────────

/** Health rules start on when the organization uses a health-care lead funnel. */
export async function getServiceAgentSettings() {
    const { organizationId } = await requirePermission('settings:manage_organization');
    const funnel = resolveLeadFunnel(await SettingsService.getLeadFunnelSettings(organizationId));
    return await SettingsService.getServiceAgentSettings(organizationId, funnel.preset === 'psychology_clinic');
}

/** Services and units saved only in the assistant before they moved to Configurações → Agenda. */
export async function getAgendaLegacyKnowledge() {
    const { organizationId } = await requirePermission('settings:manage_organization');
    const [stored, scheduling] = await Promise.all([
        SettingsService.getStoredServiceAgentSettings(organizationId),
        SchedulingService.settings(organizationId),
    ]);
    return legacyAgentKnowledge(stored, scheduling);
}

export async function getServiceAgentDocuments() {
    const { organizationId } = await requirePermission('settings:manage_organization');
    return await ServiceAgentDocumentService.list(organizationId);
}

/** Use or stop using a document; files are added through /api/assistant/documents. */
export async function setServiceAgentDocumentEnabled(id: string, enabled: boolean) {
    const { organizationId } = await requireAuditedAdminAction('service_agent.documents.manage');
    if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id) || typeof enabled !== 'boolean') return { success: false as const, error: 'Pedido inválido.' };
    try {
        await ServiceAgentDocumentService.setEnabled(organizationId, id, enabled);
        return { success: true as const };
    } catch {
        return { success: false as const, error: 'Não foi possível atualizar o documento.' };
    }
}

export async function deleteServiceAgentDocument(id: string) {
    const { organizationId } = await requireAuditedAdminAction('service_agent.documents.manage');
    if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) return { success: false as const, error: 'Pedido inválido.' };
    try {
        await ServiceAgentDocumentService.remove(organizationId, id);
        return { success: true as const };
    } catch {
        return { success: false as const, error: 'Não foi possível remover o documento.' };
    }
}

/** AI provider connection; the key itself never comes back to the browser. */
export async function getServiceAgentLlm() {
    const { organizationId } = await requirePermission('settings:manage_organization');
    return await ServiceAgentLlmService.getView(organizationId);
}

export async function saveServiceAgentLlm(input: { provider?: string; model: string; effort: string; apiKey?: string }) {
    const { organizationId, userId } = await requireAuditedAdminAction('service_agent.llm.manage');
    const apiKey = typeof input?.apiKey === 'string' ? input.apiKey.trim() : '';
    const provider = input?.provider === undefined ? 'anthropic' : input.provider;
    if (!isServiceAgentLlmProvider(provider)) return { success: false as const, error: 'Provedor inválido.' };
    if (!isServiceAgentLlmModel(provider, input?.model) || !isServiceAgentLlmEffort(input?.effort)) {
        return { success: false as const, error: 'Modelo ou nível de esforço inválido.' };
    }
    if (apiKey && !looksLikeProviderKey(provider, apiKey)) {
        return { success: false as const, error: SERVICE_AGENT_LLM_KEY_ERRORS[provider] };
    }
    try {
        await ServiceAgentLlmService.save(organizationId, userId, { provider, model: input.model, effort: input.effort, apiKey: apiKey || null });
        return { success: true as const, value: await ServiceAgentLlmService.getView(organizationId) };
    } catch (error) {
        const reason = error instanceof Error ? error.message : '';
        if (reason === 'PROVIDER_KEY_REQUIRED') return { success: false as const, error: 'Para trocar de provedor, cole a chave do novo provedor.' };
        const notReady = reason === 'SECRET_BOX_NOT_CONFIGURED';
        return { success: false as const, error: notReady ? 'O servidor ainda não tem a chave de criptografia (CRM_SECRETS_KEY).' : 'Não foi possível salvar a conexão com a IA.' };
    }
}

export async function removeServiceAgentLlmKey() {
    const { organizationId, userId } = await requireAuditedAdminAction('service_agent.llm.manage');
    try {
        await ServiceAgentLlmService.removeKey(organizationId, userId);
        return { success: true as const, value: await ServiceAgentLlmService.getView(organizationId) };
    } catch {
        return { success: false as const, error: 'Não foi possível remover a chave.' };
    }
}

export async function testServiceAgentLlm() {
    const { organizationId } = await requireAuditedAdminAction('service_agent.llm.manage');
    const result = await ServiceAgentLlmService.test(organizationId);
    return { ...result, value: await ServiceAgentLlmService.getView(organizationId) };
}

/**
 * Test conversation: the configuration on screen (saved or not), the
 * documents in use and the saved key answer one message. Nothing is stored
 * and the assistant has no access to the agenda yet.
 */
export async function testServiceAgentConversation(settings: unknown, messages: unknown) {
    const { organizationId } = await requireAuditedAdminAction('service_agent.test');
    const conversation = sanitizeServiceAgentTestMessages(messages);
    if (!conversation) return { ok: false as const, message: 'Conversa inválida. Recomece o teste.' };
    try {
        const funnel = resolveLeadFunnel(await SettingsService.getLeadFunnelSettings(organizationId));
        const [org, documents, payment, policyNames] = await Promise.all([
            SettingsService.getOrgSettings(organizationId).catch(() => null),
            ServiceAgentDocumentService.enabledContents(organizationId),
            PaymentService.settings(organizationId).catch(() => null),
            PaymentService.policyNames(organizationId).catch(() => undefined),
        ]);
        const config = sanitizeServiceAgentSettings(settings, funnel.preset === 'psychology_clinic');
        const instructions = buildServiceAgentInstructions(config, (org as { name?: string } | null)?.name || '', documents) + '\n\n' + SERVICE_AGENT_TEST_NOTE
            + (isOngoingAgentConversation(conversation) ? '\n' + AGENT_ONGOING_NOTE : '') + '\n' + AGENT_HANDOFF_NOTE
            + (payment && policyNames !== undefined ? '\n' + paymentAgentNote(payment, policyNames) : '');
        return await ServiceAgentLlmService.reply(organizationId, instructions, conversation);
    } catch {
        return { ok: false as const, message: 'Não foi possível testar agora.' };
    }
}

export async function saveServiceAgentSettings(settings: unknown) {
    const { organizationId } = await requireAuditedAdminAction('service_agent.save');
    const result = await SettingsService.saveServiceAgentSettings(organizationId, settings);
    if (!result.success) return result;
    revalidatePath('/settings');
    revalidatePath('/assistente');
    // Back with the agenda's services and units, as the screen shows them.
    return { success: true as const, value: await SettingsService.getServiceAgentSettings(organizationId, result.value.healthMode) };
}

// ─── SERVICE FLOWS (Fluxos de atendimento) ──────────────────────────────────

export async function getServiceFlowsSettings() {
    const { organizationId } = await requirePermission('settings:manage_organization');
    return await SettingsService.getServiceFlowsSettings(organizationId);
}

export async function saveServiceFlowsSettings(settings: unknown) {
    const { organizationId } = await requireAuditedAdminAction('service_flows.save');
    const result = await SettingsService.saveServiceFlowsSettings(organizationId, settings);
    if (result.success) revalidatePath('/fluxos');
    return result;
}

// ─── PIPELINE STAGES ─────────────────────────────────────────────────────────

export async function getPipelineStages(): Promise<PipelineStage[]> {
    const { organizationId } = await requireSessionContext();
    return await SettingsService.getPipelineStages(organizationId);
}

export async function savePipelineStages(stages: PipelineStage[]) {
    const { organizationId } = await requireAuditedAdminAction('pipeline.save');
    const result = await SettingsService.savePipelineStages(organizationId, stages);
    if (result.success) {
        revalidatePath('/settings');
        revalidatePath('/pipeline');
    }
    return result;
}
