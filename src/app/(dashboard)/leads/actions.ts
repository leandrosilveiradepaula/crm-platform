'use server';

import { Lead } from '@/types/lead';
import { revalidatePath } from 'next/cache';
import { requireSessionContext } from '@/lib/auth-server';
import { requirePermission } from '@/lib/server-authorization';
import { SettingsService } from '@/services/SettingsService';
import { isLeadStageKey, resolveLeadFunnel, type LeadFunnel } from '../../../config/lead-funnel';

import { LeadService } from '@/services/LeadService';

export async function getLeads() {
    const { userId, organizationId } = await requireSessionContext();
    return await LeadService.getLeads(userId, organizationId);
}

export async function createLead(lead: Partial<Lead>) {
    const { userId, organizationId } = await requireSessionContext();
    const data = await LeadService.createLead(userId, organizationId, lead);
    revalidatePath('/leads');
    return data;
}

export async function updateLead(id: string, updates: Partial<Lead>) {
    const { userId, organizationId } = await requireSessionContext();
    await LeadService.updateLead(userId, id, organizationId, updates);
    revalidatePath('/leads');
}

export async function deleteLead(id: string) {
    const { userId, organizationId } = await requireSessionContext();
    await LeadService.deleteLead(userId, id, organizationId);
    revalidatePath('/leads');
}

/** The organization's lead funnel (Kanban columns). */
export async function getLeadFunnel(): Promise<LeadFunnel> {
    const { organizationId } = await requireSessionContext();
    return resolveLeadFunnel(await SettingsService.getLeadFunnelSettings(organizationId));
}

/**
 * Move a lead to another Kanban column. Only the status changes, and only to
 * a column of the caller's organization funnel.
 */
export async function updateLeadStage(id: string, status: string) {
    const { userId, organizationId } = await requirePermission('leads:edit');
    const funnel = resolveLeadFunnel(await SettingsService.getLeadFunnelSettings(organizationId));
    if (typeof id !== 'string' || !id || !isLeadStageKey(funnel, status)) {
        return { success: false, error: 'Etapa inválida para este funil.' };
    }
    await LeadService.updateLead(userId, id, organizationId, { status });
    revalidatePath('/leads');
    return { success: true };
}
