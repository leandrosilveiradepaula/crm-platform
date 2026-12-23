'use server';

import { requireSessionContext } from '@/lib/auth-server';
import { requirePermission } from '@/lib/server-authorization';
import { createAdminClient } from '@/lib/supabase/admin';
import { PatientRecordService, type PatientAgendaItem, type PatientFinance } from '@/services/PatientRecordService';

const ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export type PatientRecord = { agenda: PatientAgendaItem[]; finance: PatientFinance | null };

/**
 * Appointments for everyone who opens the record; payments, refunds and credit
 * only for administrators, managers and Finance. The reading is audited, and
 * without the audit record nothing is shown.
 */
export async function getPatientRecord(leadId: string): Promise<{ ok: true; record: PatientRecord } | { ok: false; error: string }> {
    const { userId, organizationId } = await requireSessionContext();
    if (typeof leadId !== 'string' || !ID.test(leadId)) return { ok: false, error: 'Paciente inválido.' };
    const canSeeFinance = await requirePermission('billing:view').then(() => true, () => false);
    try {
        const { error } = await createAdminClient().from('audit_logs').insert({
            user_name: userId, organization_id: organizationId, action: 'clinical.patient.view',
            details: `lead ${leadId}: agenda${canSeeFinance ? ' e financeiro' : ''}`, category: 'security',
        });
        if (error) throw new Error('AUDIT_UNAVAILABLE');
        const [agenda, finance] = await Promise.all([
            PatientRecordService.agenda(organizationId, leadId),
            canSeeFinance ? PatientRecordService.finance(organizationId, leadId) : Promise.resolve(null),
        ]);
        return { ok: true, record: { agenda, finance } };
    } catch {
        return { ok: false, error: 'Não foi possível carregar a ficha do paciente.' };
    }
}
