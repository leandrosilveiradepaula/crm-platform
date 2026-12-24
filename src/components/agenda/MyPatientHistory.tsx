'use client';

import { useState, useTransition } from 'react';
import { Loader2 } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { SessionNotes } from '@/components/leads/SessionNotes';
import { getMyPatientHistory, type MyPatientHistoryItem } from '@/app/(dashboard)/minha-agenda/actions';
import { APPOINTMENT_MODALITY_LABELS } from '@/config/scheduling';

const when = (iso: string) => new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short' }).format(new Date(iso));
const situation = (item: MyPatientHistoryItem) => item.status === 'cancelled' ? 'Cancelada' : item.attendance === 'attended' ? 'Veio' : item.attendance === 'no_show' ? 'Faltou' : 'Sem presença';

/** Past appointments and the professional's own anotações de atendimento for a patient of "Minha agenda". */
export function MyPatientHistory({ leadId }: { leadId: string }) {
    const [data, setData] = useState<{ name: string; items: MyPatientHistoryItem[]; referral: { cid: string; doctorName: string; issuedOn: string | null } | null } | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [pending, start] = useTransition();
    const load = () => start(async () => {
        const result = await getMyPatientHistory(leadId);
        if (result.ok) { setData({ name: result.patientName, items: result.items, referral: result.referral }); setError(null); } else setError(result.error);
    });
    if (!data) {
        return (
            <div className="mt-2">
                <Button type="button" variant="outline" disabled={pending} onClick={load}>
                    {pending && <Loader2 className="h-4 w-4 animate-spin" />} Histórico do paciente
                </Button>
                {error && <p role="alert" className="mt-2 text-metadata-ui">{error}</p>}
            </div>
        );
    }
    return (
        <section aria-label={`Histórico de ${data.name}`} className="mt-3 space-y-3 rounded-[var(--radius-control)] bg-background/60 p-3">
            <h4 className="ds-type-body font-semibold [overflow-wrap:anywhere]">Histórico de {data.name}</h4>
            {data.referral && <p className="text-metadata-ui">Encaminhamento: CID {data.referral.cid || 'não informado'}{data.referral.doctorName ? ` · ${data.referral.doctorName}` : ''}{data.referral.issuedOn ? ` · ${new Date(`${data.referral.issuedOn}T00:00:00`).toLocaleDateString('pt-BR')}` : ''}</p>}
            <ul className="space-y-1 text-metadata-ui">
                {data.items.map((item) => (
                    <li key={item.id}>
                        {when(item.start)} · {item.serviceName}{item.modality ? ` · ${APPOINTMENT_MODALITY_LABELS[item.modality]}` : ''} · {situation(item)}
                    </li>
                ))}
            </ul>
            <SessionNotes leadId={leadId} />
        </section>
    );
}
