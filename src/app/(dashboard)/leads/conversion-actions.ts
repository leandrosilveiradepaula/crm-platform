'use server';

import { Lead } from '@/types/lead';
import { revalidatePath } from 'next/cache';
import { requirePermission } from '@/lib/server-authorization';
import { SettingsService } from '@/services/SettingsService';
import { LeadService } from '@/services/LeadService';
import { resolveLeadFunnel } from '../../../config/lead-funnel';

/**
 * Converts a company lead into an account, contact and opportunity (B2B).
 * Organizations whose leads are people do not convert into companies: there
 * the lead simply moves to the funnel's won column.
 */
export async function convertLeadToDeal(leadId: string, conversionData: Partial<Lead>) {
    const { userId, organizationId } = await requirePermission('leads:edit');
    const funnel = resolveLeadFunnel(await SettingsService.getLeadFunnelSettings(organizationId));
    if (funnel.contactModel === 'person') {
        return { success: false, error: 'Nesta organização o lead não vira empresa. Mova-o para a etapa final do funil.' };
    }
    const result = await LeadService.convertLeadToDeal(userId, organizationId, leadId, conversionData || {});

    revalidatePath('/leads');
    revalidatePath('/customers');
    revalidatePath('/pipeline');

    return result;
}
