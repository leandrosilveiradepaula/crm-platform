import { createAdminClient } from '@/lib/supabase/admin';

export type PaymentPolicy = {
    id: string; name: string; trigger_kind: 'after_session' | 'booking' | 'weekly' | 'monthly';
    scope: 'all_open' | 'triggering_appointment'; weekday: number | null; monthly_day: number | null; active: boolean;
};
export type PaymentPolicyInput = Omit<PaymentPolicy, 'id'> & { id: string | null };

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

    static async missing(organizationId: string) {
        const db = createAdminClient();
        const patients: { lead_id: string; patient_name: string }[] = [];
        for (let offset = 0; ; offset += 1000) {
            const { data, error } = await db.rpc('list_payment_policy_patients', { p_org: organizationId }).range(offset, offset + 999);
            if (error) throw new Error('Não foi possível carregar pacientes sem política.');
            patients.push(...(data ?? []));
            if (!data || data.length < 1000) return patients;
        }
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
        return (data ?? []) as { policy_key: string; patient_count: number }[];
    }

    static async activate(organizationId: string, userId: string, expected: Record<string, number>) {
        const { error } = await createAdminClient().rpc('activate_payment_policies', { p_org: organizationId, p_user: userId, p_expected: expected });
        if (error) throw new Error(error.message.includes('PAYMENT_POLICY_PREVIEW_CHANGED') ? 'Os pacientes mudaram. Confira a conversão novamente.' : 'Não foi possível ativar as políticas.');
    }

    static async save(organizationId: string, userId: string, value: PaymentPolicyInput) {
        const { error } = await createAdminClient().rpc('save_payment_policy', {
            p_org: organizationId, p_user: userId, p_id: value.id, p_name: value.name, p_trigger: value.trigger_kind,
            p_scope: value.scope, p_weekday: value.weekday, p_monthly_day: value.monthly_day, p_active: value.active,
        });
        if (error) throw new Error(error.message.includes('PAYMENT_POLICY_IN_USE') ? 'Esta política tem pacientes e não pode ser desativada.' : 'Não foi possível salvar a política.');
    }

    static async assign(organizationId: string, userId: string, leadId: string, policyId: string | null) {
        const { error } = await createAdminClient().rpc('assign_patient_payment_policy', { p_org: organizationId, p_user: userId, p_lead: leadId, p_policy: policyId });
        if (error) throw new Error('Não foi possível atribuir a política.');
    }
}
