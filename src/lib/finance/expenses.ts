export const EXPENSE_CATEGORIES = ['rent', 'payroll', 'taxes', 'utilities', 'supplies', 'services', 'marketing', 'other'] as const;
export type ExpenseCategory = typeof EXPENSE_CATEGORIES[number];
export const EXPENSE_CATEGORY_LABELS: Record<ExpenseCategory, string> = {
    rent: 'Aluguel e condomínio', payroll: 'Salários e encargos', taxes: 'Impostos e taxas', utilities: 'Água, luz e internet',
    supplies: 'Materiais de consumo', services: 'Serviços contratados', marketing: 'Divulgação', other: 'Outras',
};
/** Months one recurring expense may be written ahead. */
export const MAX_EXPENSE_REPEAT = 24;
const MAX_AMOUNT_CENTS = 1_000_000_000;

export type NewExpense = {
    category: ExpenseCategory; description: string; supplier: string | null; amountCents: number;
    dueOn: string; competenceMonth: string; repeat: number;
};
export type ExpenseStatus = 'paid' | 'overdue' | 'open';

export function isDay(value: unknown): value is string {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
    const parsed = new Date(`${value}T00:00:00.000Z`);
    return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export const isMonth = (value: unknown): value is string => typeof value === 'string' && /^20\d{2}-(0[1-9]|1[0-2])$/.test(value);

/** "1.234,56", "1234,56" or "1234.56" in cents; null when it is not a positive amount. */
export function parseAmountCents(value: unknown): number | null {
    if (typeof value !== 'string') return null;
    const text = value.replace(/^\s*R\$/i, '').replace(/\s/g, '');
    const match = /^(\d{1,3}(?:\.\d{3})+|\d+)(?:,(\d{1,2}))?$/.exec(text) ?? /^(\d+)\.(\d{1,2})$/.exec(text);
    if (!match) return null;
    const cents = Number(match[1]!.replace(/\./g, '')) * 100 + Number((match[2] ?? '').padEnd(2, '0'));
    return cents > 0 && cents <= MAX_AMOUNT_CENTS ? cents : null;
}

const oneLine = (value: unknown) => typeof value === 'string' ? value.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim() : '';

export function parseNewExpense(input: unknown): { ok: true; value: NewExpense } | { ok: false; error: string } {
    const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
    const category = EXPENSE_CATEGORIES.find((item) => item === raw.category);
    if (!category) return { ok: false, error: 'Escolha a categoria.' };
    const description = oneLine(raw.description);
    if (description.length < 2 || description.length > 120) return { ok: false, error: 'Descreva a despesa (2 a 120 caracteres).' };
    const supplier = oneLine(raw.supplier);
    if (supplier.length > 120) return { ok: false, error: 'O nome do fornecedor é longo demais.' };
    const amountCents = parseAmountCents(raw.amount);
    if (amountCents === null) return { ok: false, error: 'Informe o valor, por exemplo 1.250,00.' };
    if (!isDay(raw.dueOn) || raw.dueOn < '2000-01-01' || raw.dueOn > '2100-12-31') return { ok: false, error: 'Informe o vencimento.' };
    const competence = raw.competenceMonth === undefined || raw.competenceMonth === '' ? raw.dueOn.slice(0, 7) : raw.competenceMonth;
    if (!isMonth(competence)) return { ok: false, error: 'Informe o mês de competência.' };
    const repeat = raw.repeat === undefined || raw.repeat === '' ? 1 : Number(raw.repeat);
    if (!Number.isInteger(repeat) || repeat < 1 || repeat > MAX_EXPENSE_REPEAT) {
        return { ok: false, error: `Repita por 1 a ${MAX_EXPENSE_REPEAT} meses.` };
    }
    return { ok: true, value: { category, description, supplier: supplier || null, amountCents, dueOn: raw.dueOn, competenceMonth: competence, repeat } };
}

/** The same day some months later; a shorter month takes its last day. */
export function addMonths(day: string, months: number): string {
    const [year, month, date] = day.split('-').map(Number) as [number, number, number];
    const last = new Date(Date.UTC(year, month - 1 + months + 1, 0));
    last.setUTCDate(Math.min(date, last.getUTCDate()));
    return last.toISOString().slice(0, 10);
}

export function installments(expense: NewExpense): Array<{ dueOn: string; competenceMonth: string }> {
    return Array.from({ length: expense.repeat }, (_, index) => ({
        dueOn: addMonths(expense.dueOn, index),
        competenceMonth: addMonths(`${expense.competenceMonth}-01`, index).slice(0, 7),
    }));
}

export function expenseStatus(dueOn: string, paidOn: string | null, today: string): ExpenseStatus {
    if (paidOn) return 'paid';
    return dueOn < today ? 'overdue' : 'open';
}

/** A payment already made: a real day, not in the future. */
export const isPaymentDay = (value: unknown, today: string): value is string => isDay(value) && value <= today && value >= '2000-01-01';
