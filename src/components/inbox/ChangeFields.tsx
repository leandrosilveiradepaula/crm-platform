'use client';

import { Input } from '@/components/ui/input';
import { ThemeSelect } from '@/components/ui/theme/ThemeComponents';
import { cancelReasonGroup } from '@/config/agenda-insights';
import { formatSlotTime, type AppointmentView } from '@/config/scheduling';
import { changeChargeDue, type ChargeDecision } from '@/config/payment';
import type { ConversationScheduling } from '@/app/(dashboard)/atendimento/scheduling-actions';

type Context = Pick<ConversationScheduling, 'cancellation' | 'timeZone' | 'loadedAt'>;
export type ChangeForm = { choice: string; resolution: string; amount: string };
export const emptyChange: ChangeForm = { choice: '', resolution: '', amount: '' };

type ChangeItem = Pick<AppointmentView, 'start' | 'payment' | 'cancelRequestedAt' | 'rescheduleRequestedAt'>;

export function changePreview(data: Context, item: ChangeItem, form: ChangeForm, moving: boolean, reason = '') {
    const requested = moving ? item.rescheduleRequestedAt : item.cancelRequestedAt;
    const rule = changeChargeDue(data, item.start, Date.parse(requested || data.loadedAt), cancelReasonGroup(reason) === 'clinic', moving);
    const charge = rule ?? (form.choice === 'charge' ? true : form.choice === 'waive' ? false : null);
    const resolvePaid = charge === false && item.payment === 'paid';
    const amountCents = /^\d{1,6}([,.]\d{1,2})?$/.test(form.amount) ? Math.round(Number(form.amount.replace(',', '.')) * 100) : 0;
    const resolution = form.resolution === 'credit' || form.resolution === 'refund' ? form.resolution : undefined;
    const decision: ChargeDecision = { charge: moving && rule !== null ? null : charge,
        ...(resolvePaid ? { amountCents, resolution } : {}) };
    return { requested, choose: rule === null, charge, resolvePaid, decision,
        valid: charge !== null && (!resolvePaid || Boolean(resolution && amountCents > 0 && amountCents <= 10000000)) };
}

export function ChangeFields({ preview, data, form, update }: {
    preview: ReturnType<typeof changePreview>; data: Context; form: ChangeForm; update: (value: ChangeForm) => void;
}) {
    return <div className="grid w-full min-w-0 gap-2 ds-type-label text-foreground">
        {preview.requested && <p>Aviso registrado em {formatSlotTime(preview.requested, data.timeZone)}.</p>}
        {preview.choose && <label>Remarcação com menos de {data.cancellation.freeHours} horas de antecedência
            <ThemeSelect className="mt-1 h-10 w-full min-w-0" value={form.choice} onChange={(e) => update({ ...emptyChange, choice: e.target.value })}>
                <option value="">Decida sobre o horário anterior</option>
                <option value="charge">Cobrar o horário perdido</option>
                <option value="waive">Não cobrar o horário perdido</option>
            </ThemeSelect>
        </label>}
        <p role="status">{preview.charge === null ? 'A equipe precisa escolher antes de confirmar.'
            : preview.charge ? 'O horário original será cobrado conforme o valor registrado e a cobertura.'
                : 'Sem cobrança pelo horário original.'}</p>
        {preview.resolvePaid && <>
            <label>Esta consulta já foi paga. O pagamento será mantido.
                <ThemeSelect className="mt-1 h-10 w-full min-w-0" value={form.resolution} onChange={(e) => update({ ...form, resolution: e.target.value })}>
                    <option value="">Escolha a pendência do Financeiro</option>
                    <option value="credit">Crédito a aplicar</option>
                    <option value="refund">Devolução a fazer</option>
                </ThemeSelect>
            </label>
            <label>Valor pago conferido no extrato (R$)
                <Input className="mt-1 h-10" inputMode="decimal" value={form.amount} placeholder="0,00" onChange={(e) => update({ ...form, amount: e.target.value })} />
            </label>
            <p>O Financeiro fará a conferência. Nenhum valor será movimentado automaticamente.</p>
        </>}
    </div>;
}
