export const GUARDIAN_RELATIONSHIPS = ['parent', 'relative', 'company', 'other'] as const;
export type GuardianRelationship = typeof GUARDIAN_RELATIONSHIPS[number];
export const GUARDIAN_RELATIONSHIP_LABELS: Record<GuardianRelationship, string> = {
    parent: 'Pai ou mãe', relative: 'Familiar', company: 'Empresa', other: 'Outro',
};

export interface FinancialGuardian {
    enabled: boolean;
    name: string;
    relationship: GuardianRelationship | null;
    cpf: string;
    phone: string;
    email: string;
    optedIn: boolean;
    /** The authorized number is still the guardian's current number. */
    phoneMatches: boolean;
    updatedAt: string | null;
}

export interface FinancialGuardianInput {
    enabled: boolean;
    name: string;
    relationship: GuardianRelationship | null;
    cpf: string;
    phone: string;
    email: string;
}
