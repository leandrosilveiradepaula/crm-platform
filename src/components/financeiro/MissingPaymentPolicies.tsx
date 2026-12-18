import { PatientPaymentPolicy } from '@/components/leads/PatientPaymentPolicy';

export function MissingPaymentPolicies({ patients, canEdit }: { patients: { lead_id: string; patient_name: string }[]; canEdit: boolean }) {
    if (!patients.length) return null;
    return <section role="alert" className="space-y-2 rounded-[var(--radius-panel)] border border-warning bg-warning-subtle p-4">
        <h2 className="font-semibold">{patients.length} {patients.length === 1 ? 'paciente sem política de pagamento' : 'pacientes sem política de pagamento'}</h2>
        <p className="ds-type-label">Esses pacientes não geram cobrança até receberem uma política.</p>
        <ul className="space-y-2">{patients.map((patient) => <li key={patient.lead_id} className="min-w-0 rounded-[var(--radius-control)] border border-border bg-card p-3">
            <span className="[overflow-wrap:anywhere]">{patient.patient_name}</span>
            {canEdit && <PatientPaymentPolicy leadId={patient.lead_id} />}
        </li>)}</ul>
        {!canEdit && <p className="ds-type-label">Peça a um membro da equipe com permissão para editar pacientes que atribua as políticas.</p>}
    </section>;
}
