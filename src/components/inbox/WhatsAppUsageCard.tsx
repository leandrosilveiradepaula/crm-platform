import { WHATSAPP_FREE_SERVICE_PER_MONTH, type WhatsAppMonthUsage } from '@/config/whatsapp-usage';

const number = (value: number) => value.toLocaleString('pt-BR');
const monthLabel = (month: string) => {
    const [year, value] = month.split('-');
    return `${value}/${year}`;
};

/** WhatsApp messages of the current and previous month: what went through and what Meta charged. */
export function WhatsAppUsageCard({ months }: { months: WhatsAppMonthUsage[] | null }) {
    if (!months) return <p role="alert" className="ds-type-body text-destructive-readable">Não foi possível contar as mensagens do WhatsApp.</p>;
    const current = months[0];
    const left = WHATSAPP_FREE_SERVICE_PER_MONTH - current.freeAllowanceUsed;
    const rows: Array<{ label: string; value: (month: WhatsAppMonthUsage) => string }> = [
        { label: 'Recebidas', value: (month) => number(month.received) },
        { label: 'Enviadas pelo CRM', value: (month) => number(month.sent) },
        { label: 'Cobradas pela Meta', value: (month) => month.chargedByCategory.length
            ? `${number(month.charged)} (${month.chargedByCategory.map((item) => `${item.label}: ${number(item.count)}`).join(', ')})`
            : number(month.charged) },
        { label: `Atendimento dentro da franquia (${number(WHATSAPP_FREE_SERVICE_PER_MONTH)})`, value: (month) => number(month.freeAllowanceUsed) },
        { label: 'Outras sem cobrança', value: (month) => number(month.otherFree) },
    ];
    return (
        <section aria-labelledby="whatsapp-usage-title" className="space-y-3 rounded-[var(--radius-panel)] border border-border bg-card p-4">
            <div>
                <h2 id="whatsapp-usage-title" className="ds-type-body font-semibold text-foreground">Mensagens do WhatsApp</h2>
                <p className="text-metadata-ui text-muted-foreground">
                    Recebidas e enviadas são as registradas no CRM. A cobrança é a informada pela Meta na API oficial; na conexão não oficial ela não existe.
                </p>
            </div>
            <div className="overflow-x-auto">
                <table className="w-full ds-type-body">
                    <thead>
                        <tr className="border-b border-border text-left text-muted-foreground">
                            <th scope="col" className="py-2 pr-4 font-medium">Mês</th>
                            {months.map((month) => <th key={month.month} scope="col" className="py-2 pr-4 font-medium">{monthLabel(month.month)}</th>)}
                        </tr>
                    </thead>
                    <tbody>
                        {rows.map((row) => <tr key={row.label} className="border-b border-border last:border-0">
                            <th scope="row" className="py-2 pr-4 text-left font-normal text-muted-foreground">{row.label}</th>
                            {months.map((month) => <td key={month.month} className="py-2 pr-4 text-foreground tabular-nums">{row.value(month)}</td>)}
                        </tr>)}
                    </tbody>
                </table>
            </div>
            {current.freeAllowanceUsed >= WHATSAPP_FREE_SERVICE_PER_MONTH * 0.8 && <p role="status" className="ds-type-label text-warning-readable">
                {left > 0 ? `Restam ${number(left)} mensagens de atendimento na franquia do mês. ` : 'A franquia de atendimento do mês acabou. '}
                Sem forma de pagamento cadastrada na Meta, o que passar não é entregue.
            </p>}
            <p className="text-metadata-ui text-muted-foreground">O mês segue o horário da clínica; a fatura da Meta usa o fuso da conta do WhatsApp.</p>
        </section>
    );
}
