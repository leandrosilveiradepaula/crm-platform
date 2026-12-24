import { createAdminClient } from '@/lib/supabase/admin';
import { normalizeTaxId } from '@/lib/string-utils';
import { whatsappDigits } from '@/utils/whatsapp';
import { GUARDIAN_RELATIONSHIPS, type FinancialGuardian, type FinancialGuardianInput, type GuardianRelationship } from '@/config/financial-guardian';

export type { FinancialGuardian, FinancialGuardianInput } from '@/config/financial-guardian';

interface Row {
    enabled: boolean; name: string | null; relationship: string | null; cpf: string | null; phone: string | null; email: string | null;
    whatsapp_billing_opt_in: boolean; whatsapp_billing_opt_in_phone: string | null; whatsapp_billing_consent_updated_at: string | null;
}
const COLUMNS = 'enabled,name,relationship,cpf,phone,email,whatsapp_billing_opt_in,whatsapp_billing_opt_in_phone,whatsapp_billing_consent_updated_at';

const view = (row: Row | null): FinancialGuardian => ({
    enabled: row?.enabled === true,
    name: row?.name ?? '',
    relationship: (GUARDIAN_RELATIONSHIPS as readonly string[]).includes(row?.relationship ?? '') ? row!.relationship as GuardianRelationship : null,
    cpf: row?.cpf ?? '',
    phone: row?.phone ?? '',
    email: row?.email ?? '',
    optedIn: row?.whatsapp_billing_opt_in === true,
    phoneMatches: row?.whatsapp_billing_opt_in === true && Boolean(row.phone) && row.whatsapp_billing_opt_in_phone === row.phone,
    updatedAt: row?.whatsapp_billing_consent_updated_at ?? null,
});

/** The person billed instead of the patient (kept apart from the patient row; see the migration). */
export class FinancialGuardianService {
    static async get(organizationId: string, leadId: string): Promise<FinancialGuardian> {
        const { data, error } = await createAdminClient().from('patient_financial_guardians').select(COLUMNS)
            .eq('organization_id', organizationId).eq('lead_id', leadId).maybeSingle();
        if (error) throw new Error('Não foi possível carregar o responsável financeiro.');
        return view(data as Row | null);
    }

    /**
     * Who must be billed and asked for consent: the enabled guardian, or null when the patient is billed.
     * `phone` is digits only. Throws when the database cannot answer, so a send never falls back silently.
     */
    static async activeFor(organizationId: string, patientId: string): Promise<{
        name: string; phone: string | null; optedIn: boolean; optInPhone: string | null;
    } | null> {
        const { data, error } = await createAdminClient().from('patient_financial_guardians').select(COLUMNS)
            .eq('organization_id', organizationId).eq('lead_id', patientId).maybeSingle();
        if (error) throw new Error('FINANCIAL_GUARDIAN_UNAVAILABLE');
        const row = data as Row | null;
        if (!row?.enabled) return null;
        const phone = whatsappDigits(row.phone);
        return {
            name: row.name ?? '',
            phone: phone && /^\d{10,20}$/.test(phone) ? phone : null,
            optedIn: row.whatsapp_billing_opt_in === true,
            optInPhone: row.whatsapp_billing_opt_in_phone,
        };
    }

    /** Names of the enabled guardians of these patients (patient id -> name). */
    static async namesFor(organizationId: string, patientIds: string[]): Promise<Map<string, string>> {
        const ids = [...new Set(patientIds)];
        if (!ids.length) return new Map();
        const { data, error } = await createAdminClient().from('patient_financial_guardians').select('lead_id,name')
            .eq('organization_id', organizationId).eq('enabled', true).in('lead_id', ids);
        if (error || !Array.isArray(data)) throw new Error('FINANCIAL_GUARDIAN_UNAVAILABLE');
        return new Map((data as Array<{ lead_id: string; name: string | null }>).filter((row) => row.name).map((row) => [row.lead_id, row.name as string]));
    }

    /**
     * The single patient whose enabled guardian has this WhatsApp number, or null when none or more than one
     * (siblings sharing a guardian are ambiguous: the conversation is not linked by guess).
     */
    static async patientByPhone(organizationId: string, waId: string): Promise<string | null> {
        const digits = whatsappDigits(waId);
        if (!digits || digits.length < 10) return null;
        const { data, error } = await createAdminClient().from('patient_financial_guardians').select('lead_id,phone')
            .eq('organization_id', organizationId).eq('enabled', true).like('phone', `%${digits.slice(-8)}`).limit(5);
        if (error || !Array.isArray(data)) return null;
        const matches = new Set((data as Array<{ lead_id: string; phone: string | null }>)
            .filter((row) => whatsappDigits(row.phone) === digits).map((row) => row.lead_id));
        return matches.size === 1 ? [...matches][0] : null;
    }

    static async save(organizationId: string, userId: string, leadId: string, input: FinancialGuardianInput) {
        const { error } = await createAdminClient().rpc('set_patient_financial_guardian', {
            p_org: organizationId, p_user: userId, p_lead: leadId, p_enabled: input.enabled,
            p_name: input.name, p_relationship: input.relationship, p_cpf: input.cpf ? normalizeTaxId(input.cpf) : null,
            p_phone: input.phone, p_email: input.email,
        });
        if (error) throw new Error(/INVALID_FINANCIAL_GUARDIAN/.test(error.message || '')
            ? 'Informe o nome e um telefone com DDD do responsável.' : 'Não foi possível salvar o responsável financeiro.');
    }

    /** LGPD request of the guardian: erases their data only; the patient and the financial records stay. */
    static async erase(organizationId: string, userId: string, leadId: string): Promise<boolean> {
        const { data, error } = await createAdminClient().rpc('erase_patient_financial_guardian', { p_org: organizationId, p_lead: leadId, p_actor: userId });
        if (error) throw new Error('Não foi possível excluir os dados do responsável.');
        return data === true;
    }

    static async setConsent(organizationId: string, userId: string, leadId: string, optedIn: boolean) {
        const { error } = await createAdminClient().rpc('set_financial_guardian_whatsapp_consent', {
            p_org: organizationId, p_user: userId, p_lead: leadId, p_opted: optedIn,
        });
        if (error) throw new Error('Não foi possível salvar a autorização do responsável.');
    }
}
