import { createAdminClient } from '@/lib/supabase/admin';
import { SCHEDULING_SETTINGS_KEY, sanitizeSchedulingSettings } from '@/config/scheduling';
import { AlertService } from './AlertService';
import { PixProofService, type AwaitingProof } from './PixProofService';

/** The bank may date a Pix a few days away from what the patient's receipt says. */
const WINDOW_DAYS = 3;

const shift = (day: string, days: number) => new Date(Date.parse(`${day}T00:00:00.000Z`) + days * 86_400_000).toISOString().slice(0, 10);

type Credit = { id: string; amount_cents: number; posted_on: string; matched_charge_id: string | null };

/** After a statement import: proofs of its days with no credit of their value are told to Finance. */
export class PixProofAlertService {
    /**
     * The last day of the statement is left out: it may have been exported before the day ended.
     * A proof whose value is unknown is not judged. Returns how many alerts were raised and
     * never throws: the import already happened.
     */
    static async check(organizationId: string, startOn: string | null, endOn: string | null): Promise<number> {
        if (!startOn || !endOn) return 0;
        try {
            const db = createAdminClient();
            const proofs = await PixProofService.awaiting(organizationId);
            if (!proofs.length) return 0;
            const settings = await db.from('app_settings').select('value')
                .eq('organization_id', organizationId).eq('key', SCHEDULING_SETTINGS_KEY).maybeSingle();
            if (settings.error) return 0;
            const day = new Intl.DateTimeFormat('en-CA', {
                timeZone: sanitizeSchedulingSettings(settings.data?.value).timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
            });
            const covered = proofs.flatMap((proof) => {
                const paidOn = proof.extractedDate ?? day.format(new Date(proof.receivedAt));
                return proof.amountCents !== null && paidOn >= startOn && paidOn < endOn ? [{ proof, paidOn, amount: proof.amountCents }] : [];
            });
            if (!covered.length) return 0;

            const days = covered.map((item) => item.paidOn).sort();
            const { data, error } = await db.from('pix_bank_statement_credits').select('id,amount_cents,posted_on,matched_charge_id')
                .eq('organization_id', organizationId)
                .gte('posted_on', shift(days[0], -WINDOW_DAYS)).lte('posted_on', shift(days[days.length - 1], WINDOW_DAYS))
                .in('amount_cents', [...new Set(covered.map((item) => item.amount))]).limit(1000);
            if (error || !Array.isArray(data)) return 0;
            const credits = data as Credit[];
            const ownerOf = await PixProofAlertService.owners(organizationId, credits);

            const missing: AwaitingProof[] = covered.filter((item) => !credits.some((credit) => {
                const owner = ownerOf.get(credit.id);
                return Number(credit.amount_cents) === item.amount
                    && credit.posted_on >= shift(item.paidOn, -WINDOW_DAYS) && credit.posted_on <= shift(item.paidOn, WINDOW_DAYS)
                    && (!owner || owner === item.proof.patientId);
            })).map((item) => item.proof);
            for (const proof of missing) {
                await AlertService.tryRaise(organizationId, 'pix_proof_not_found', { ref: proof.id, leadId: proof.patientId });
            }
            return missing.length;
        } catch {
            console.error('[PixProofAlertService] could not check the proofs of a statement');
            return 0;
        }
    }

    /** Patient of each credit already used, as a settlement or as a partial payment. */
    private static async owners(organizationId: string, credits: Credit[]): Promise<Map<string, string>> {
        const owners = new Map<string, string>();
        if (!credits.length) return owners;
        const db = createAdminClient();
        const parts = await db.from('monthly_billing_charge_partials').select('credit_id,charge_id')
            .eq('organization_id', organizationId).in('credit_id', credits.map((credit) => credit.id));
        if (parts.error) throw new Error('partials unavailable');
        const chargeOf = new Map(credits.flatMap((credit) => credit.matched_charge_id ? [[credit.id, credit.matched_charge_id]] : []));
        for (const part of (parts.data ?? []) as Array<{ credit_id: string; charge_id: string }>) chargeOf.set(part.credit_id, part.charge_id);
        // A credit that paid a prepaid package belongs to the patient who bought it.
        const sales = await db.from('patient_package_sales').select('bank_credit_id,patient_id')
            .eq('organization_id', organizationId).in('bank_credit_id', credits.map((credit) => credit.id));
        if (sales.error) throw new Error('package sales unavailable');
        for (const sale of (sales.data ?? []) as Array<{ bank_credit_id: string; patient_id: string }>) owners.set(sale.bank_credit_id, sale.patient_id);
        if (!chargeOf.size) return owners;
        const charges = await db.from('monthly_billing_charges').select('id,patient_id')
            .eq('organization_id', organizationId).in('id', [...new Set(chargeOf.values())]);
        if (charges.error) throw new Error('charges unavailable');
        const patientOf = new Map(((charges.data ?? []) as Array<{ id: string; patient_id: string }>).map((row) => [row.id, row.patient_id]));
        for (const [creditId, chargeId] of chargeOf) owners.set(creditId, patientOf.get(chargeId) ?? 'unknown');
        return owners;
    }
}
