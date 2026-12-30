import { createAdminClient } from '@/lib/supabase/admin';
import { PROOF_WAIT_DAYS, proofStillWaits } from '@/lib/finance/pix-proof';

/** A proof whose money no statement has shown yet. */
export type AwaitingProof = {
    id: string;
    patientId: string;
    chargeId: string | null;
    receivedAt: string;
    /** What the image says, else what the charge still asks for; null when neither is known. */
    amountCents: number | null;
    extractedDate: string | null;
};

type ProofRow = {
    id: string; charge_id: string | null; patient_id: string | null; received_at: string;
    is_pix_receipt: boolean | null; extracted_amount_cents: number | null; extracted_date: string | null;
};

const cents = (value: unknown): number | null => {
    const parsed = Number(value);
    return value !== null && Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= 50_000_000_000 ? parsed : null;
};

/** Reads only: kept apart from the capture service so alerts, agenda and jobs can ask cheaply. */
export class PixProofService {
    /**
     * Proofs whose money no statement has shown. Pass patients or proofs to narrow; without
     * either, the latest of the organization. A read that fails throws: callers decide.
     */
    static async awaiting(organizationId: string, only: { patientIds?: string[]; ids?: string[] } = {}, now = Date.now()): Promise<AwaitingProof[]> {
        const wanted = only.ids ?? only.patientIds;
        if (wanted && !wanted.length) return [];
        const db = createAdminClient();
        let query = db.from('monthly_pix_receipts')
            .select('id,charge_id,patient_id,received_at,is_pix_receipt,extracted_amount_cents,extracted_date')
            .eq('organization_id', organizationId).gte('received_at', new Date(now - PROOF_WAIT_DAYS * 86_400_000).toISOString());
        if (only.ids) query = query.in('id', only.ids.slice(0, 200));
        else if (only.patientIds) query = query.in('patient_id', only.patientIds.slice(0, 500));
        const { data, error } = await query.order('received_at', { ascending: false }).limit(500);
        if (error || !Array.isArray(data)) throw new Error('Não foi possível carregar os comprovantes Pix.');
        const proofs = data as ProofRow[];
        if (!proofs.length) return [];

        type Charge = { id: string; patient_id: string; status: 'open' | 'paid' | 'replaced'; amount_cents: number; paid_at: string | null };
        const patientIds = [...new Set(proofs.map((proof) => proof.patient_id).filter((id): id is string => Boolean(id)))];
        const chargeIds = [...new Set(proofs.map((proof) => proof.charge_id).filter((id): id is string => Boolean(id)))];
        const columns = 'id,patient_id,status,amount_cents,paid_at';
        const [linked, paid] = await Promise.all([
            chargeIds.length ? db.from('monthly_billing_charges').select(columns).eq('organization_id', organizationId).in('id', chargeIds)
                : Promise.resolve({ data: [], error: null }),
            patientIds.length ? db.from('monthly_billing_charges').select(columns).eq('organization_id', organizationId)
                .eq('status', 'paid').in('patient_id', patientIds).gte('paid_at', new Date(now - (PROOF_WAIT_DAYS + 5) * 86_400_000).toISOString())
                : Promise.resolve({ data: [], error: null }),
        ]);
        if (linked.error || paid.error) throw new Error('Não foi possível conferir as cobranças dos comprovantes.');
        const charges = new Map(((linked.data ?? []) as Charge[]).map((charge) => [charge.id, charge]));
        const paidAt = new Map<string, string[]>();
        for (const charge of (paid.data ?? []) as Charge[]) {
            if (charge.paid_at) paidAt.set(charge.patient_id, [...paidAt.get(charge.patient_id) ?? [], charge.paid_at]);
        }

        const waiting = proofs.flatMap((proof) => {
            const charge = proof.charge_id ? charges.get(proof.charge_id) : undefined;
            const patientId = proof.patient_id ?? charge?.patient_id;
            if (!patientId || !proofStillWaits({
                receivedAt: proof.received_at, chargeStatus: charge?.status ?? null, isPixReceipt: proof.is_pix_receipt,
            }, paidAt.get(patientId) ?? [])) return [];
            return [{ proof, patientId, charge }];
        });
        // What is left to pay of the open charges, counting partial payments.
        const openIds = [...new Set(waiting.flatMap((item) => item.charge?.status === 'open' ? [item.charge.id] : []))];
        const partial = new Map<string, number>();
        if (openIds.length) {
            const parts = await db.from('monthly_billing_charge_partials').select('charge_id,amount_cents')
                .eq('organization_id', organizationId).in('charge_id', openIds);
            if (parts.error) throw new Error('Não foi possível conferir os recebimentos parciais.');
            for (const part of (parts.data ?? []) as Array<{ charge_id: string; amount_cents: number }>) {
                partial.set(part.charge_id, (partial.get(part.charge_id) ?? 0) + Number(part.amount_cents));
            }
        }
        return waiting.map(({ proof, patientId, charge }) => ({
            id: proof.id, patientId, chargeId: proof.charge_id, receivedAt: proof.received_at, extractedDate: proof.extracted_date,
            amountCents: cents(proof.extracted_amount_cents ?? (charge ? Number(charge.amount_cents) - (partial.get(charge.id) ?? 0) : null)),
        }));
    }
}
