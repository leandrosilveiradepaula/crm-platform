import type { ParticularReason, PlanPendency } from './health-plan-rules';

/** Client-safe types and limits of the patient's health plan data (no server imports here). */
export const PATIENT_PLAN_LIMITS = { card: 60, holder: 200, password: 200, token: 100 } as const;

export interface PatientHealthPlan {
    planId: string;
    planName: string;
    cardNumber: string;
    holderName: string;
    cardValidUntil: string | null;
    startedOn: string | null;
    /** The password is never sent to the browser; only whether one is saved. */
    hasPassword: boolean;
    /** The plan still on the clinic's list. */
    planStillAccepted: boolean;
    requires: { card: boolean; password: boolean; token: boolean; referral: boolean };
}

export interface PatientHealthPlanInput {
    planId: string | null;
    cardNumber: string;
    holderName: string;
    cardValidUntil: string | null;
    startedOn: string | null;
    /** undefined: keep the saved password; null: remove it; text: replace it. */
    password?: string | null;
}

export interface PatientReferral {
    id: string;
    mimeType: string;
    cid: string;
    doctorName: string;
    issuedOn: string | null;
    /** Last day the referral covers; null: no expiry stated. */
    validUntil: string | null;
    /** Plan sessions it authorizes; null: not stated. */
    sessionsAuthorized: number | null;
    signatureConfirmed: boolean;
    signatureConfirmedAt: string | null;
    extractionStatus: 'not_run' | 'read' | 'unavailable' | 'failed';
    createdAt: string;
}

export interface PatientReferralInput {
    cid: string;
    doctorName: string;
    issuedOn: string | null;
    validUntil?: string | null;
    sessionsAuthorized?: number | null;
    signatureConfirmed: boolean;
}

export interface AppointmentPlanView {
    appointmentId: string;
    leadId: string;
    planName: string | null;
    pendencies: Array<{ key: PlanPendency; label: string; decision: boolean }>;
    particular: ParticularReason | null;
    token: string | null;
    requiresToken: boolean;
    sessionNumber: number;
    monthlyLimit: number | null;
    waitingUntil: string | null;
}

/** One consultation of a patient with a registered plan that still needs something from the Recepção. */
export interface PlanPendingItem {
    appointmentId: string;
    patientId: string;
    patientName: string;
    start: string;
    serviceName: string;
    planName: string;
    pendencies: Array<{ key: PlanPendency; label: string; decision: boolean }>;
}
