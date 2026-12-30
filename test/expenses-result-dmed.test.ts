import { existsSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

type Row = Record<string, unknown>;
const fixture = vi.hoisted(() => ({
    role: 'finance',
    tables: {} as Record<string, Record<string, unknown>[]>,
    rpc: {} as Record<string, unknown>,
    audit: [] as string[],
    guardians: [] as unknown[],
    leadWrites: [] as unknown[],
}));

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/server-authorization', async () => {
    const { roleAllowsPermission } = await import('@/lib/permission-matrix');
    return { requirePermission: async (permission: Parameters<typeof roleAllowsPermission>[1]) => {
        if (!roleAllowsPermission(fixture.role, permission)) throw new Error('Forbidden: server-side permission required');
        return { organizationId: 'org', userId: 'user', role: fixture.role };
    } };
});
vi.mock('@/lib/financial-audit', () => ({ requireFinancialAudit: async (_context: unknown, action: string) => { fixture.audit.push(action); } }));
vi.mock('@/services/FinancialGuardianService', () => ({ FinancialGuardianService: { save: async (...args: unknown[]) => { fixture.guardians.push(args); } } }));
vi.mock('@/services/LeadService', () => ({ LeadService: { createLead: async (...args: unknown[]) => { fixture.leadWrites.push(args); return {}; } } }));
vi.mock('@/services/SettingsService', () => ({ SettingsService: { getLeadFunnelSettings: async () => ({ contactModel: 'person' }) } }));
vi.mock('@/components/layout/PageHeader', () => ({ PageHeader: ({ title, children }: { title: string; children?: React.ReactNode }) => React.createElement('header', null, title, children) }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({
    rpc: async (name: string) => name in fixture.rpc ? { data: fixture.rpc[name], error: null } : { data: null, error: { code: 'PGRST202' } },
    from: (table: string) => {
        const filters: ((row: Row) => boolean)[] = [];
        let write: { kind: 'insert' | 'update' | 'delete'; value?: Row | Row[] } | null = null;
        const rows = () => (fixture.tables[table] ??= []);
        const run = () => {
            if (write?.kind === 'insert') {
                const added = [write.value].flat().map((value, index) => ({ id: uuid(100 + rows().length + index), paid_on: null, ...value }));
                rows().push(...added);
                return { data: added, error: null };
            }
            const found = rows().filter((row) => filters.every((filter) => filter(row)));
            if (write?.kind === 'update') for (const row of found) Object.assign(row, write.value);
            if (write?.kind === 'delete') fixture.tables[table] = rows().filter((row) => !found.includes(row));
            return { data: found, error: null };
        };
        const query = {
            select: () => query,
            insert: (value: Row | Row[]) => { write = { kind: 'insert', value }; return query; },
            update: (value: Row) => { write = { kind: 'update', value }; return query; },
            delete: () => { write = { kind: 'delete' }; return query; },
            eq: (column: string, value: unknown) => { filters.push((row) => row[column] === value); return query; },
            is: (column: string, value: unknown) => { filters.push((row) => (row[column] ?? null) === value); return query; },
            not: (column: string, _operator: string, value: unknown) => { filters.push((row) => (row[column] ?? null) !== value); return query; },
            in: (column: string, values: unknown[]) => { filters.push((row) => values.includes(row[column])); return query; },
            gte: (column: string, value: string) => { filters.push((row) => String(row[column]) >= value); return query; },
            lt: (column: string, value: string) => { filters.push((row) => String(row[column]) < value); return query; },
            order: () => query,
            limit: () => query,
            maybeSingle: async () => { const { data, error } = run(); return { data: data?.[0] ?? null, error }; },
            then: (resolve: (value: unknown) => unknown) => Promise.resolve(run()).then(resolve),
        };
        return query;
    },
}) }));

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;

import { createExpense, deleteExpense, payExpense, reopenExpense } from '../src/app/(dashboard)/financeiro/despesas/actions';
import { createLead } from '../src/app/(dashboard)/leads/actions';
import { saveFinancialGuardian } from '../src/app/(dashboard)/leads/payment-preference-actions';
import { GET as exportDmed } from '../src/app/api/financeiro/dmed/route';
import { DmedContent } from '../src/components/financeiro/DmedContent';
import { ExpensesContent } from '../src/components/financeiro/ExpensesContent';
import { ResultContent } from '../src/components/financeiro/ResultContent';
import { BILLING_PATHS } from '../src/config/workspace';
import { isValidCpf } from '../src/lib/cpf';
import { buildDmed, dmedCsv, type DmedPatient } from '../src/lib/finance/dmed';
import { installments, parseAmountCents, parseNewExpense } from '../src/lib/finance/expenses';
import { cashMonths, monthResult } from '../src/lib/finance/result';
import { ClinicExpenseService } from '../src/services/ClinicExpenseService';
import { dmedYear } from '../src/services/DmedReportService';

/** 2027-03-20, 11:00 in São Paulo. */
const NOW = Date.parse('2027-03-20T14:00:00Z');
const CPF = '529.982.247-25', OTHER_CPF = '111.444.777-35';
const expense = { category: 'rent', description: 'Aluguel da sala', amount: '1.250,00', dueOn: '2027-01-31', repeat: '3' };
const stored = () => fixture.tables.clinic_expenses ?? [];

beforeEach(() => {
    Object.assign(fixture, { role: 'finance', audit: [], guardians: [], leadWrites: [], rpc: {} });
    fixture.tables = { app_settings: [], clinic_expenses: [] };
});

describe('expenses', () => {
    it('R1: writes a recurring expense month by month, on the last day of a shorter month', async () => {
        expect(await createExpense(expense)).toEqual({ success: true });
        expect(stored().map((row) => [row.due_on, row.competence_month, row.amount_cents])).toEqual([
            ['2027-01-31', '2027-01-01', 125000], ['2027-02-28', '2027-02-01', 125000], ['2027-03-31', '2027-03-01', 125000],
        ]);
        expect(new Set(stored().map((row) => row.series_id)).size).toBe(1);
        expect(fixture.audit).toEqual(['expense.create']);
    });

    it('R1: keeps a competence of another month and refuses too many months', () => {
        const parsed = parseNewExpense({ ...expense, competenceMonth: '2026-12', repeat: '2' });
        expect(parsed.ok && installments(parsed.value).map((part) => part.competenceMonth)).toEqual(['2026-12', '2027-01']);
        expect(parseNewExpense({ ...expense, repeat: '25' })).toMatchObject({ ok: false });
        expect(parseNewExpense({ ...expense, amount: '0' })).toMatchObject({ ok: false });
        expect(parseNewExpense({ ...expense, dueOn: '2027-02-30' })).toMatchObject({ ok: false });
        expect([parseAmountCents('1250'), parseAmountCents('1250,5'), parseAmountCents('1250.50'), parseAmountCents('R$ 1.250,00'), parseAmountCents('1,2,3'), parseAmountCents('-5')])
            .toEqual([125000, 125050, 125050, 125000, null, null]);
    });

    it('R2: does not mark as paid on a future or invalid day', async () => {
        await ClinicExpenseService.create('org', 'user', { ...expense, repeat: '1' });
        const id = String(stored()[0]!.id);
        await expect(ClinicExpenseService.pay('org', 'user', id, '2027-03-21', NOW)).rejects.toThrow('futuro');
        await expect(ClinicExpenseService.pay('org', 'user', id, '2027-02-30', NOW)).rejects.toThrow('futuro');
        expect(stored()[0]!.paid_on).toBeNull();
        await ClinicExpenseService.pay('org', 'user', id, '2027-03-20', NOW);
        expect(stored()[0]).toMatchObject({ paid_on: '2027-03-20', paid_by: 'user' });
        await expect(ClinicExpenseService.pay('org', 'user', id, '2027-03-19', NOW)).rejects.toThrow('já foi paga');
    });

    it('R3: deletes a paid expense only after the payment is undone, and keeps paid months of a series', async () => {
        await createExpense(expense);
        const [first, second] = stored().map((row) => String(row.id));
        expect(await payExpense(second!, '2026-01-10')).toEqual({ success: true });
        expect(await deleteExpense(second!, false)).toEqual({ success: false, error: 'Desfaça o pagamento antes de excluir.' });
        expect(await deleteExpense(first!, true)).toEqual({ success: true });
        expect(stored().map((row) => row.id)).toEqual([second]);
        expect(await reopenExpense(second!)).toEqual({ success: true });
        expect(await deleteExpense(second!, false)).toEqual({ success: true });
        expect(stored()).toEqual([]);
    });

    it('lists the month and what earlier months left unpaid', async () => {
        await ClinicExpenseService.create('org', 'user', { ...expense, repeat: '3' });
        const rows = stored();
        for (const row of rows) row.organization_id = 'org';
        rows[0]!.paid_on = '2027-02-01';
        const list = await ClinicExpenseService.list('org', '2027-03', NOW);
        expect(list.rows.map((row) => row.dueOn)).toEqual(['2027-03-31']);
        expect(list.earlier.map((row) => row.dueOn)).toEqual(['2027-02-28']);
        const html = renderToStaticMarkup(React.createElement(ExpensesContent, { list, canChange: true }));
        expect(html).toContain('De meses anteriores, sem pagamento');
        expect(html).toContain('Marcar como paga');
    });

    it('lets only who confirms money change expenses', async () => {
        fixture.role = 'manager';
        for (const attempt of [createExpense(expense), payExpense(uuid(1), '2027-01-01'), reopenExpense(uuid(1)), deleteExpense(uuid(1), false)]) {
            expect(await attempt).toEqual({ success: false, error: expect.stringMatching(/^Não foi possível/) });
        }
        expect(stored()).toEqual([]);
        expect(fixture.audit).toEqual([]);
    });
});

describe('result and cash flow', () => {
    const month = {
        sessions: 4, unpricedSessions: 1, privateSessions: 2, planSessions: 2, privateCents: 40000, planCents: 18000, planLossCents: 9000,
        payoutCents: 20000, payoutCoverages: ['particular'],
        expenses: [{ category: 'taxes', cents: 3000 }, { category: 'rent', cents: 10000 }],
    };

    it('R9, R10: takes plan refusals off the revenue and warns about what is missing', () => {
        const result = monthResult('2027-02', month);
        expect(result).toMatchObject({ revenueCents: 49000, expenseCents: 13000, resultCents: 16000, unpricedSessions: 1, payoutPending: true });
        expect(result.expenses.map((item) => item.category)).toEqual(['rent', 'taxes']);
        expect(monthResult('2027-02', { ...month, payoutCoverages: ['particular', 'plan'] }).payoutPending).toBe(false);
        const html = renderToStaticMarkup(React.createElement(ResultContent, { month: '2027-02', result, cash: [] }));
        expect(html).toContain('1 consulta(s) sem preço');
        expect(html).toContain('repasse deste mês ainda não está fechado');
    });

    it('R9: counts money given back only as money out', () => {
        const [row] = cashMonths([{
            month: '2027-02', privateCents: 40000, planCents: 9000, expenseCents: 13000, payoutCents: 20000, refundCents: 5000, unmatchedCents: 700, unmatchedCount: 1,
        }]);
        expect(row).toMatchObject({ inCents: 49000, outCents: 38000, netCents: 11000 });
        expect(() => cashMonths([{ month: '2027-02' }])).toThrow('FINANCE_INVALID_DATA');
    });
});

describe('DMED support', () => {
    const patients: DmedPatient[] = [
        { patientId: 'child', name: 'Bia Lima', cpf: '', guardian: { name: 'Carla Lima', relationship: 'parent', cpf: CPF } },
        { patientId: 'adult', name: 'Ana Souza', cpf: OTHER_CPF, guardian: null },
        { patientId: 'staff', name: 'Davi', cpf: '123.456.789-00', guardian: { name: 'Empresa X', relationship: 'company', cpf: '11.222.333/0001-81' } },
        { patientId: 'nocpf', name: 'Edu', cpf: '111.111.111-11', guardian: null },
    ];
    const totals = [
        { patientId: 'child', receivedCents: 30000, refundedCents: 0 }, { patientId: 'adult', receivedCents: 20000, refundedCents: 5000 },
        { patientId: 'staff', receivedCents: 10000, refundedCents: 0 }, { patientId: 'nocpf', receivedCents: 1000, refundedCents: 0 },
    ];

    it('R7: puts the guardian or the patient as payer and leaves company payments apart', () => {
        const report = buildDmed(2026, totals, patients);
        expect(report.rows.map((row) => [row.payerName, row.beneficiaryName, row.netCents])).toEqual([
            ['Ana Souza', 'Ana Souza', 15000], ['Carla Lima', 'Bia Lima', 30000], ['Edu', 'Edu', 1000],
        ]);
        expect(report.companyRows.map((row) => row.payerName)).toEqual(['Empresa X']);
        expect(report).toMatchObject({ receivedCents: 51000, refundedCents: 5000, netCents: 46000 });
    });

    it('R8: keeps a line with a missing or invalid CPF, shows why and exports it', () => {
        const report = buildDmed(2026, totals, patients);
        expect(report.rows.map((row) => row.issues)).toEqual([[], ['Paciente sem CPF'], ['CPF do pagador inválido']]);
        expect(report.pendingCount).toBe(2);
        const csv = dmedCsv(report);
        expect(csv).toContain('"Carla Lima";"529.982.247-25";"Bia Lima";"";"300,00";"0,00";"300,00";"Paciente sem CPF"');
        expect(csv).toContain('"Não: pago por empresa"');
        expect(renderToStaticMarkup(React.createElement(DmedContent, { year: 2026, report }))).toContain('Pagos por empresa');
    });

    it('writes a plain number with punctuation, so a spreadsheet keeps the leading zero', () => {
        const report = buildDmed(2026, [{ patientId: 'zero', receivedCents: 100, refundedCents: 0 }], [{ patientId: 'zero', name: 'Zeca', cpf: '01234567890', guardian: null }]);
        expect(report.rows[0]!.issues).toEqual([]);
        expect(dmedCsv(report)).toContain('"Zeca";"012.345.678-90";"Zeca";"012.345.678-90"');
    });

    it('asks for the year being declared and is only for who confirms money, on record', async () => {
        expect([dmedYear('2025'), dmedYear(undefined, new Date('2027-02-10')), dmedYear('abc', new Date('2027-07-10'))]).toEqual([2025, 2026, 2027]);
        fixture.rpc = { finance_dmed_totals: [{ patientId: 'adult', receivedCents: 20000, refundedCents: 0 }] };
        fixture.tables.leads = [{ organization_id: 'org', id: 'adult', contact_name: 'Ana Souza', company: '', cnpj: OTHER_CPF }];
        fixture.tables.patient_financial_guardians = [];
        const request = new Request('https://crm.test/api/financeiro/dmed?ano=2026');
        fixture.role = 'manager';
        expect((await exportDmed(request)).status).toBe(403);
        expect(fixture.audit).toEqual([]);
        fixture.role = 'finance';
        const response = await exportDmed(request);
        expect(response.status).toBe(200);
        expect(await response.text()).toContain('Ana Souza');
        expect(fixture.audit).toEqual(['dmed.export']);
    });
});

describe('CPF', () => {
    it('R11: checks both digits', () => {
        expect([CPF, OTHER_CPF, '52998224725'].every(isValidCpf)).toBe(true);
        expect(['', '529.982.247-24', '111.111.111-11', '5299822472', 'abc52998224725', null].some(isValidCpf)).toBe(false);
    });

    it('R11: does not save a patient with a wrong CPF', async () => {
        fixture.role = 'admin';
        await expect(createLead({ contact_name: 'Ana', phone: '11988887777', cnpj: '123.456.789-00' })).rejects.toThrow('CPF válido');
        expect(fixture.leadWrites).toEqual([]);
        await createLead({ contact_name: 'Ana', phone: '11988887777', cnpj: CPF });
        expect(fixture.leadWrites).toHaveLength(1);
    });

    it('R11: does not save a guardian with a wrong CPF, and takes a company number', async () => {
        const guardian = { enabled: true, name: 'Carla', relationship: 'parent', cpf: '123.456.789-00', phone: '', email: '' };
        expect(await saveFinancialGuardian(uuid(1), guardian)).toMatchObject({ success: false });
        expect(fixture.guardians).toEqual([]);
        expect(await saveFinancialGuardian(uuid(1), { ...guardian, relationship: 'company', cpf: '11222333000181' })).toEqual({ success: true });
        expect(await saveFinancialGuardian(uuid(1), { ...guardian, cpf: CPF })).toEqual({ success: true });
        expect(fixture.guardians).toHaveLength(2);
    });
});

describe('financial profile routes', () => {
    it('opens every screen under Financeiro', () => {
        const root = join(process.cwd(), 'src/app/(dashboard)/financeiro');
        const screens = readdirSync(root, { withFileTypes: true })
            .filter((entry) => entry.isDirectory() && existsSync(join(root, entry.name, 'page.tsx')))
            .map((entry) => `/financeiro/${entry.name}`);
        expect(screens).toContain('/financeiro/inadimplencia');
        for (const screen of ['/financeiro', ...screens]) expect(BILLING_PATHS, screen).toContain(screen);
    });
});
