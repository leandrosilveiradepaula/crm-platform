'use server';

import { revalidatePath } from 'next/cache';
import { UserService } from '@/services/UserService';
import { SettingsService, type PipelineStage } from '@/services/SettingsService';
import { ServiceAgentDocumentService } from '@/services/ServiceAgentDocumentService';
// Relative import: server action tests load this module without path aliases.
import { resolveVocabulary, type BusinessVocabulary, type VocabularySettings } from '../../../config/vocabulary';
import { resolveLeadFunnel, type LeadFunnelSettings } from '../../../config/lead-funnel';
import { requireSessionContext } from '@/lib/auth-server';
import { requirePermission } from '@/lib/server-authorization';
import { requireAuditedAdminAction } from '@/lib/admin-audit';

// ─── USERS ──────────────────────────────────────────────────────────────────

export async function getUsers() {
    const { organizationId } = await requirePermission('settings:manage_users');
    return await UserService.getUsers(organizationId);
}

export async function updateUserRole(userId: string, role: string) {
    const { organizationId } = await requireAuditedAdminAction('users.update_role');
    const result = await UserService.updateUserRole(userId, organizationId, role);
    if (result.success) revalidatePath('/settings');
    return result;
}

export async function archiveUserAction(userId: string, newOwnerId?: string) {
    const { organizationId, userId: actorId } = await requireAuditedAdminAction('users.archive');
    if (actorId === userId) throw new Error('Forbidden: cannot archive your own admin identity');
    const result = await UserService.archiveUser(userId, organizationId, newOwnerId);
    if (result.success) revalidatePath('/settings');
    return result;
}

export async function updateUserProfile(userId: string, updates: {
    name?: string;
    phone?: string;
    email?: string;
    role?: string;
    roles?: string[];
}) {
    const { organizationId } = await requireAuditedAdminAction('users.update');
    const result = await UserService.updateUserProfile(userId, organizationId, updates);
    if (result.success) revalidatePath('/settings');
    return result;
}

export async function createInvitationAction(email: string, role: string) {
    const { organizationId, userId } = await requireAuditedAdminAction('users.invite');
    return await UserService.createInvitation(email, role, organizationId, userId);
}


// ─── MY PROFILE ─────────────────────────────────────────────────────────────

export async function updateMyProfile(data: { full_name?: string; phone?: string }) {
    const { userId, organizationId } = await requireSessionContext();
    const result = await UserService.updateMyProfile(userId, organizationId, data);
    if (result.success) revalidatePath('/settings');
    return result;
}

// ─── ORGANIZATION SETTINGS ───────────────────────────────────────────────────

export async function getOrgSettings() {
    const { organizationId } = await requireSessionContext();
    return await SettingsService.getOrgSettings(organizationId);
}

export async function saveOrgSettings(settings: any) {
    const { organizationId } = await requireAuditedAdminAction('organization.save');
    const result = await SettingsService.saveOrgSettings(organizationId, settings);
    if (result.success) revalidatePath('/settings');
    return result;
}

// ─── BUSINESS VOCABULARY ─────────────────────────────────────────────────────

export async function getVocabularySettings() {
    const { organizationId } = await requireSessionContext();
    return await SettingsService.getVocabularySettings(organizationId);
}

export async function getOrganizationVocabulary(): Promise<BusinessVocabulary> {
    const { organizationId } = await requireSessionContext();
    return resolveVocabulary(await SettingsService.getVocabularySettings(organizationId));
}

export async function saveVocabularySettings(settings: VocabularySettings) {
    const { organizationId } = await requireAuditedAdminAction('vocabulary.save');
    const result = await SettingsService.saveVocabularySettings(organizationId, settings);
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

// ─── VIRTUAL ASSISTANT ───────────────────────────────────────────────────────

/** Health rules start on when the organization uses a health-care lead funnel. */
export async function getServiceAgentSettings() {
    const { organizationId } = await requirePermission('settings:manage_organization');
    const funnel = resolveLeadFunnel(await SettingsService.getLeadFunnelSettings(organizationId));
    return await SettingsService.getServiceAgentSettings(organizationId, funnel.preset === 'psychology_clinic');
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

export async function saveServiceAgentSettings(settings: unknown) {
    const { organizationId } = await requireAuditedAdminAction('service_agent.save');
    const result = await SettingsService.saveServiceAgentSettings(organizationId, settings);
    if (result.success) revalidatePath('/settings');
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
