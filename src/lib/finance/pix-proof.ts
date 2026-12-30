/**
 * A WhatsApp proof never settles anything: it only says money is expected. These rules say
 * whether it is still waiting for a bank statement to show that money.
 */

/** A proof older than this no longer holds a booking or shows as waiting. */
export const PROOF_WAIT_DAYS = 60;
/** A proof may be sent a few days after the statement already settled the charge. */
const LATE_PROOF_DAYS = 3;

export type ProofState = { receivedAt: string; chargeStatus: 'open' | 'paid' | 'replaced' | null; isPixReceipt: boolean | null };

/** `paidAt` holds when charges of the same patient were paid. */
export function proofStillWaits(proof: ProofState, paidAt: readonly string[]): boolean {
    if (proof.isPixReceipt === false || proof.chargeStatus === 'paid') return false;
    if (proof.chargeStatus === 'open') return true;
    // No charge, or a replaced one: any later payment of this patient answers it.
    const from = Date.parse(proof.receivedAt) - LATE_PROOF_DAYS * 86_400_000;
    return !paidAt.some((at) => Date.parse(at) >= from);
}
