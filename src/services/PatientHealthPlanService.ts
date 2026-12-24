import { createAdminClient } from '@/lib/supabase/admin';
import { isSecretBoxReady, openSecret, sealSecret } from '@/lib/secret-box';
import type { PatientPlanFacts } from '@/config/health-plan-rules';
import { PATIENT_PLAN_LIMITS, type PatientHealthPlan, type PatientHealthPlanInput } from '@/config/patient-health-plan';
import { SchedulingService } from './SchedulingService';

interface Row {
    plan_id: string; plan_name: string; card_number: string | null; holder_name: string | null;
    card_valid_until: string | null; started_on: string | null; password_sealed: string | null;
}
const COLUMNS = 'plan_id,plan_name,card_number,holder_name,card_valid_until,started_on,password_sealed';
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (value: unknown): string | null => {
    if (typeof value !== 'string' || !DATE.test(value)) return null;
    const date = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : null;
};
const text = (value: unknown, max: number) => typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max) : '';

/** The patient's health plan (convênio) data. The plan password is sealed and only opened by an explicit, audited action. */
export class PatientHealthPlanService {
    static async get(organizationId: string, leadId: string): Promise<PatientHealthPlan | null> {
        const [{ data, error }, settings] = await Promise.all([
            createAdminClient().from('patient_health_plans').select(COLUMNS).eq('organization_id', organizationId).eq('lead_id', leadId).maybeSingle(),
            SchedulingService.settings(organizationId),
        ]);
        if (error) throw new Error('Não foi possível carregar o plano de saúde do paciente.');
        const row = data as Row | null;
        if (!row) return null;
        const plan = settings.healthPlans.find((item) => item.id === row.plan_id) ?? null;
        return {
            planId: row.plan_id, planName: plan?.name ?? row.plan_name, cardNumber: row.card_number ?? '', holderName: row.holder_name ?? '',
            cardValidUntil: row.card_valid_until, startedOn: row.started_on, hasPassword: Boolean(row.password_sealed), planStillAccepted: Boolean(plan),
            requires: { card: plan?.requiresCard === true, password: plan?.requiresPassword === true, token: plan?.requiresToken === true, referral: plan?.requiresReferral === true },
        };
    }

    /** What the plan rules need to know, without any secret. */
    static async facts(organizationId: string, leadId: string): Promise<{ planId: string; facts: PatientPlanFacts } | null> {
        const { data, error } = await createAdminClient().from('patient_health_plans').select(COLUMNS)
            .eq('organization_id', organizationId).eq('lead_id', leadId).maybeSingle();
        if (error) throw new Error('PATIENT_PLAN_UNAVAILABLE');
        const row = data as Row | null;
        if (!row) return null;
        return { planId: row.plan_id, facts: { hasCard: Boolean(row.card_number), hasPassword: Boolean(row.password_sealed), cardValidUntil: row.card_valid_until, startedOn: row.started_on } };
    }

    static async save(organizationId: string, userId: string, leadId: string, input: PatientHealthPlanInput): Promise<void> {
        const db = createAdminClient();
        const { data: lead } = await db.from('leads').select('id').eq('id', leadId).eq('organization_id', organizationId).is('erased_at', null).maybeSingle();
        if (!lead) throw new Error('Paciente não encontrado.');
        if (!input.planId) {
            const { error } = await db.from('patient_health_plans').delete().eq('organization_id', organizationId).eq('lead_id', leadId);
            if (error) throw new Error('Não foi possível remover o plano do paciente.');
            return;
        }
        const settings = await SchedulingService.settings(organizationId);
        const plan = settings.healthPlans.find((item) => item.id === input.planId);
        if (!plan) throw new Error('Escolha um plano da lista da clínica.');
        const cardValidUntil = input.cardValidUntil ? validDate(input.cardValidUntil) : null;
        const startedOn = input.startedOn ? validDate(input.startedOn) : null;
        if ((input.cardValidUntil && !cardValidUntil) || (input.startedOn && !startedOn)) throw new Error('Confira as datas informadas.');

        const { data: current } = await db.from('patient_health_plans').select('password_sealed').eq('organization_id', organizationId).eq('lead_id', leadId).maybeSingle();
        let passwordSealed = (current as { password_sealed: string | null } | null)?.password_sealed ?? null;
        if (input.password === null) passwordSealed = null;
        else if (typeof input.password === 'string' && input.password.length > 0) {
            if (input.password.length > PATIENT_PLAN_LIMITS.password) throw new Error('A senha é longa demais.');
            if (!isSecretBoxReady()) throw new Error('A chave de segurança do servidor não está configurada. A senha não foi salva.');
            passwordSealed = sealSecret(input.password);
        }
        const { error } = await db.from('patient_health_plans').upsert({
            organization_id: organizationId, lead_id: leadId, plan_id: plan.id, plan_name: plan.name,
            card_number: text(input.cardNumber, PATIENT_PLAN_LIMITS.card) || null, holder_name: text(input.holderName, PATIENT_PLAN_LIMITS.holder) || null,
            card_valid_until: cardValidUntil, started_on: startedOn, password_sealed: passwordSealed,
            updated_at: new Date().toISOString(), updated_by: userId,
        }, { onConflict: 'organization_id,lead_id' });
        if (error) throw new Error('Não foi possível salvar o plano do paciente.');
    }

    /** The plan password in clear text, for one explicit and audited reading by the Recepção. */
    static async revealPassword(organizationId: string, leadId: string): Promise<string | null> {
        const { data, error } = await createAdminClient().from('patient_health_plans').select('password_sealed')
            .eq('organization_id', organizationId).eq('lead_id', leadId).maybeSingle();
        if (error) throw new Error('Não foi possível ler a senha do plano.');
        const sealed = (data as { password_sealed: string | null } | null)?.password_sealed;
        if (!sealed) return null;
        try { return openSecret(sealed); } catch { throw new Error('Não foi possível abrir a senha salva.'); }
    }

    /** Patient data for an authorized export: everything but the password. */
    static async exportForLead(organizationId: string, leadId: string): Promise<unknown> {
        const plan = await PatientHealthPlanService.get(organizationId, leadId);
        return plan ? { plan: plan.planName, cardNumber: plan.cardNumber, holderName: plan.holderName, cardValidUntil: plan.cardValidUntil, startedOn: plan.startedOn, passwordSaved: plan.hasPassword } : null;
    }
}
