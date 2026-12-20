import { createAdminClient } from '@/lib/supabase/admin';
import { appointmentItem, type MonthlyBillingPreview } from '@/services/MonthlyBillingPreviewService';
import { prepareMonthlyBalance, type MonthlyBillingItem } from '@/config/monthly-billing';
import { zonedTimeToUtc } from '@/config/scheduling';

export type PaymentPolicy = {
    id: string; name: string; trigger_kind: 'after_session' | 'booking' | 'weekly' | 'monthly';
    scope: 'all_open' | 'triggering_appointment'; weekday: number | null; monthly_day: number | null; active: boolean;
};
export type PaymentPolicyInput = Omit<PaymentPolicy, 'id'> & { id: string | null; confirmedCount?: number | null };

export class PaymentPolicyService {
    static async state(organizationId: string) {
        const db = createAdminClient();
        const [activation, policies] = await Promise.all([
            db.from('payment_policy_activation').select('activated_at').eq('organization_id', organizationId).maybeSingle(),
            db.from('payment_policies').select('id,name,trigger_kind,scope,weekday,monthly_day,active').eq('organization_id', organizationId).order('name'),
        ]);
        if (activation.error || policies.error) throw new Error('Não foi possível carregar as políticas.');
        return { active: Boolean(activation.data), policies: (policies.data ?? []) as PaymentPolicy[] };
    }

    static async counts(organizationId: string) {
        const { data, error } = await createAdminClient().rpc('payment_policy_counts', { p_org: organizationId });
        if (error) throw new Error('Não foi possível contar os pacientes.');
        return (data ?? []) as { policy_id: string; patient_count: number }[];
    }

    static async missing(organizationId: string, page: number, preview: MonthlyBillingPreview | null) {
        const db = createAdminClient();
        const offset = (page - 1) * 10;
        const { data, error } = await db.rpc('list_payment_policy_patients', { p_org: organizationId }).range(offset, offset + 9);
        if (error || !Array.isArray(data)) throw new Error('Não foi possível carregar pacientes sem política.');
        const [year, month, day] = preview?.startsOn?.split('-').map(Number) ?? [];
        const from = preview?.startsOn ? zonedTimeToUtc(year, month, day, 0, 0, preview.timeZone) : NaN;
        const now = preview ? Date.parse(preview.preparedAt) : NaN;
        const patients = data.map((row) => {
            const source = Array.isArray(row.appointments) ? row.appointments : null;
            const items: (MonthlyBillingItem | null)[] | null = source?.map((item: Parameters<typeof appointmentItem>[0]) => appointmentItem(item, organizationId)) ?? null;
            const inRange = items?.filter((item) => item && item.startsAtMs >= from && item.startsAtMs < now) ?? [];
            const balance = items && items.every(Boolean) && Number.isFinite(from) && Number.isFinite(now) && from < now
                ? prepareMonthlyBalance({ organizationId, patientId: row.lead_id, activationAtMs: from, cutoffAtMs: now,
                    sourceComplete: true, appointments: items.filter((item): item is NonNullable<typeof item> => item !== null) }) : null;
            return { lead_id: String(row.lead_id), patient_name: String(row.patient_name), previous_method: row.previous_method as string | null,
                openCount: source && Number.isFinite(from) ? inRange.length : null, totalCents: balance?.status === 'ready' ? balance.totalCents : null };
        });
        return { patients, total: Number(data[0]?.total_count ?? 0), page };
    }

    static async patient(organizationId: string, leadId: string) {
        const db = createAdminClient();
        const [state, assignment, lead] = await Promise.all([
            this.state(organizationId),
            db.from('patient_payment_policies').select('policy_id').eq('organization_id', organizationId).eq('lead_id', leadId).maybeSingle(),
            db.from('leads').select('id').eq('organization_id', organizationId).eq('id', leadId).maybeSingle(),
        ]);
        if (assignment.error || lead.error || !lead.data) throw new Error('Não foi possível carregar a política do paciente.');
        return { ...state, policyId: assignment.data?.policy_id ?? null };
    }

    static async preview(organizationId: string, userId: string) {
        const { data, error } = await createAdminClient().rpc('preview_payment_policy_conversion', { p_org: organizationId, p_user: userId });
        if (error) throw new Error('Não foi possível conferir a conversão.');
        return (data ?? []) as { policy_key: string; previous_method: string | null; patient_count: number }[];
    }

    static async activate(organizationId: string, userId: string, expected: Record<string, number>) {
        const { error } = await createAdminClient().rpc('activate_payment_policies', { p_org: organizationId, p_user: userId, p_expected: expected });
        if (error) throw new Error(error.message.includes('PAYMENT_POLICY_PREVIEW_CHANGED') ? 'Os pacientes mudaram. Confira a conversão novamente.' : 'Não foi possível ativar as políticas.');
    }

    static async save(organizationId: string, userId: string, value: PaymentPolicyInput) {
        const { error } = await createAdminClient().rpc('save_payment_policy', {
            p_org: organizationId, p_user: userId, p_id: value.id, p_name: value.name, p_trigger: value.trigger_kind,
            p_scope: value.scope, p_weekday: value.weekday, p_monthly_day: value.monthly_day, p_active: value.active,
            p_confirmed_count: value.confirmedCount ?? null,
        });
        if (error) throw new Error(error.message.includes('PAYMENT_POLICY_IN_USE') ? 'Esta política tem pacientes e não pode ser desativada.' : 'Não foi possível salvar a política.');
    }

    static async assign(organizationId: string, userId: string, leadId: string, policyId: string) {
        const { error } = await createAdminClient().rpc('assign_patient_payment_policy', { p_org: organizationId, p_user: userId, p_lead: leadId, p_policy: policyId });
        if (error) throw new Error('Não foi possível atribuir a política.');
    }
}
