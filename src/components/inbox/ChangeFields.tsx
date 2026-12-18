'use client';

import { Input } from '@/components/ui/input';
import { ThemeSelect } from '@/components/ui/theme/ThemeComponents';
import { cancelReasonGroup, CLINIC_CHANGE_REASONS } from '@/config/agenda-insights';
import { formatSlotTime, type AppointmentView } from '@/config/scheduling';
import { CHANGE_NOTICE_REASON_MAX, changeChargeDue, parseAmountCents, type ChangeConfirmation } from '@/config/payment';
import type { ConversationScheduling } from '@/app/(dashboard)/atendimento/scheduling-actions';

type Context = Pick<ConversationScheduling, 'cancellation' | 'timeZone' | 'loadedAt'>;
export type ChangeForm = { moveReason: string; resolution: string; amount: string };
export const emptyChange: ChangeForm = { moveReason: '', resolution: '', amount: '' };

type ChangeItem = Pick<AppointmentView, 'start' | 'payment' | 'cancelRequestedAt' | 'rescheduleRequestedAt'>;

export function changePreview(data: Context, item: ChangeItem, form: ChangeForm, moving: boolean, reason = '') {
    const requested = moving ? [item.rescheduleRequestedAt, item.cancelRequestedAt].filter((at): at is string => Boolean(at)).sort()[0] : item.cancelRequestedAt;
    const noticeAt = Date.parse(requested || data.loadedAt);
    const showMoveReason = moving && changeChargeDue(data, item.start, noticeAt, false);
    const moveReason = showMoveReason && form.moveReason ? form.moveReason : null;
    const clinic = cancelReasonGroup(moving ? moveReason : reason) === 'clinic';
    const charge = changeChargeDue(data, item.start, noticeAt, clinic);
    const resolvePaid = charge === false && item.payment === 'paid';
    const amountCents = parseAmountCents(form.amount);
    const resolution = form.resolution === 'credit' || form.resolution === 'refund' ? form.resolution : undefined;
    const confirmation: ChangeConfirmation = { expectedCharged: charge,
        ...(resolvePaid ? { amountCents, resolution } : {}) };
    return { requested, moving, showMoveReason, moveReason, charge, resolvePaid, confirmation,
        valid: !resolvePaid || Boolean(resolution && amountCents > 0) };
}

/** The reason kept with a registered or withdrawn notice, next to the person who did it. */
export function NoticeReasonField({ id, label, value, onChange }: { id: string; label: string; value: string; onChange: (value: string) => void }) {
    return <label htmlFor={id} className="grid w-full min-w-0 gap-1 ds-type-label text-foreground">{label}
        <Input id={id} className="h-10" maxLength={CHANGE_NOTICE_REASON_MAX} value={value} placeholder="Ex.: paciente avisou por WhatsApp" onChange={(event) => onChange(event.target.value)} />
    </label>;
}

export function ChangeFields({ preview, data, form, update, canResolve }: {
    preview: ReturnType<typeof changePreview>; data: Context; form: ChangeForm; update: (value: ChangeForm) => void;
    /** billing:confirm: only they record a credit or refund. */
    canResolve: boolean;
}) {
    return <div className="grid w-full min-w-0 gap-2 ds-type-label text-foreground">
        {preview.requested && <p>Aviso registrado em {formatSlotTime(preview.requested, data.timeZone)}.</p>}
        {preview.showMoveReason && <label>Origem da remarcação
            <ThemeSelect className="mt-1 h-10 w-full min-w-0" value={form.moveReason} onChange={(e) => update({ ...emptyChange, moveReason: e.target.value })}>
                <option value="">Pedido do paciente</option>
                {CLINIC_CHANGE_REASONS.map((reason) => <option key={reason} value={reason}>{reason}</option>)}
            </ThemeSelect>
        </label>}
        <p role="status" className={preview.charge ? 'font-medium text-warning-readable' : undefined}>
            {preview.charge
                ? preview.moving
                    ? `Aviso com menos de ${data.cancellation.freeHours} horas. O horário perdido será cobrado, e a nova sessão também. Pagamentos já registrados serão mantidos.`
                    : 'O horário original será cobrado conforme o valor registrado e a cobertura.'
                : preview.moving ? 'Sem cobrança pelo horário original. A nova sessão segue a cobrança normal.' : 'Sem cobrança pelo horário original.'}
        </p>
        {preview.resolvePaid && !canResolve && <p role="alert" className="font-medium text-warning-readable">
            Esta consulta já foi paga. Só o Financeiro ou um administrador registra crédito ou devolução: peça a um administrador para fazer a alteração.
        </p>}
        {preview.resolvePaid && canResolve && <>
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
