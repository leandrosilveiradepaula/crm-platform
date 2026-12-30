import { randomUUID } from 'node:crypto';
import { addMonths, installments, isDay, isMonth, isPaymentDay, parseNewExpense, type ExpenseCategory } from '@/lib/finance/expenses';
import { createAdminClient } from '@/lib/supabase/admin';
import { PaymentLedgerService } from '@/services/PaymentLedgerService';

export type ExpenseRow = {
    id: string; seriesId: string | null; category: ExpenseCategory; description: string; supplier: string | null;
    amountCents: number; dueOn: string; competenceMonth: string; paidOn: string | null;
};
export type ExpenseList = {
    month: string; today: string;
    /** Due in the month, paid or not. */
    rows: ExpenseRow[];
    /** Still unpaid from earlier months. */
    earlier: ExpenseRow[];
    complete: boolean;
};

const COLUMNS = 'id,series_id,category,description,supplier,amount_cents,due_on,competence_month,paid_on';
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const LIMIT = 500;

type DbRow = {
    id: string; series_id: string | null; category: ExpenseCategory; description: string; supplier: string | null;
    amount_cents: number | string; due_on: string; competence_month: string; paid_on: string | null;
};
const toRow = (row: DbRow): ExpenseRow => ({
    id: row.id, seriesId: row.series_id, category: row.category, description: row.description, supplier: row.supplier,
    amountCents: Number(row.amount_cents), dueOn: row.due_on, competenceMonth: row.competence_month.slice(0, 7), paidOn: row.paid_on,
});

const validId = (id: unknown): id is string => typeof id === 'string' && UUID.test(id);

/** Server-only, tenant-scoped. Callers enforce `billing:view` (read) and `billing:confirm` (change). */
export class ClinicExpenseService {
    static async today(organizationId: string, now = Date.now()): Promise<string> {
        const timeZone = await PaymentLedgerService.timeZone(organizationId);
        return new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(now));
    }

    static async list(organizationId: string, monthInput: unknown, now = Date.now()): Promise<ExpenseList> {
        const today = await ClinicExpenseService.today(organizationId, now);
        const month = isMonth(monthInput) ? monthInput : today.slice(0, 7);
        const from = `${month}-01`;
        const db = createAdminClient();
        const [due, earlier] = await Promise.all([
            db.from('clinic_expenses').select(COLUMNS).eq('organization_id', organizationId)
                .gte('due_on', from).lt('due_on', addMonths(from, 1)).order('due_on').order('description').limit(LIMIT + 1),
            db.from('clinic_expenses').select(COLUMNS).eq('organization_id', organizationId)
                .is('paid_on', null).lt('due_on', from).order('due_on').order('description').limit(LIMIT + 1),
        ]);
        if (due.error || !Array.isArray(due.data) || earlier.error || !Array.isArray(earlier.data)) throw new Error('EXPENSES_UNAVAILABLE');
        return {
            month, today,
            rows: (due.data as DbRow[]).slice(0, LIMIT).map(toRow),
            earlier: (earlier.data as DbRow[]).slice(0, LIMIT).map(toRow),
            complete: due.data.length <= LIMIT && earlier.data.length <= LIMIT,
        };
    }

    static async create(organizationId: string, userId: string, input: unknown): Promise<number> {
        const parsed = parseNewExpense(input);
        if (!parsed.ok) throw new Error(parsed.error);
        const expense = parsed.value;
        const seriesId = expense.repeat > 1 ? randomUUID() : null;
        const rows = installments(expense).map((part) => ({
            organization_id: organizationId, series_id: seriesId, category: expense.category, description: expense.description,
            supplier: expense.supplier, amount_cents: expense.amountCents, due_on: part.dueOn,
            competence_month: `${part.competenceMonth}-01`, created_by: userId,
        }));
        const { error } = await createAdminClient().from('clinic_expenses').insert(rows);
        if (error) throw new Error('Não foi possível salvar a despesa.');
        return rows.length;
    }

    static async pay(organizationId: string, userId: string, id: unknown, paidOn: unknown, now = Date.now()): Promise<void> {
        const today = await ClinicExpenseService.today(organizationId, now);
        if (!isPaymentDay(paidOn, today)) throw new Error('Informe o dia em que foi paga; não pode ser no futuro.');
        if (!validId(id)) throw new Error('Despesa não encontrada.');
        const { data, error } = await createAdminClient().from('clinic_expenses').update({ paid_on: paidOn, paid_by: userId })
            .eq('organization_id', organizationId).eq('id', id).is('paid_on', null).select('id');
        if (error) throw new Error('Não foi possível registrar o pagamento.');
        if (!data?.length) throw new Error('Essa despesa já foi paga ou não existe.');
    }

    static async reopen(organizationId: string, id: unknown): Promise<void> {
        if (!validId(id)) throw new Error('Despesa não encontrada.');
        const { data, error } = await createAdminClient().from('clinic_expenses').update({ paid_on: null, paid_by: null })
            .eq('organization_id', organizationId).eq('id', id).not('paid_on', 'is', null).select('id');
        if (error) throw new Error('Não foi possível desfazer o pagamento.');
        if (!data?.length) throw new Error('Essa despesa não está paga.');
    }

    /** `following` also removes the later unpaid months of the same recurring expense. */
    static async remove(organizationId: string, id: unknown, following: unknown): Promise<number> {
        if (!validId(id)) throw new Error('Despesa não encontrada.');
        const db = createAdminClient();
        const { data: found, error } = await db.from('clinic_expenses').select('series_id,due_on,paid_on')
            .eq('organization_id', organizationId).eq('id', id).maybeSingle();
        if (error) throw new Error('Não foi possível excluir a despesa.');
        const row = found as { series_id: string | null; due_on: string; paid_on: string | null } | null;
        if (!row) throw new Error('Despesa não encontrada.');
        if (row.paid_on) throw new Error('Desfaça o pagamento antes de excluir.');
        const base = db.from('clinic_expenses').delete().eq('organization_id', organizationId).is('paid_on', null);
        const scoped = following === true && row.series_id && isDay(row.due_on)
            ? base.eq('series_id', row.series_id).gte('due_on', row.due_on)
            : base.eq('id', id);
        const { data, error: removeError } = await scoped.select('id');
        if (removeError) throw new Error('Não foi possível excluir a despesa.');
        return data?.length ?? 0;
    }
}
