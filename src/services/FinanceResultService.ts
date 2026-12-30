import { isMonth } from '@/lib/finance/expenses';
import { cashMonths, monthResult, type CashMonth, type MonthResult } from '@/lib/finance/result';
import { createAdminClient } from '@/lib/supabase/admin';

/** Server-only, tenant-scoped. The caller must enforce billing:view. */
export class FinanceResultService {
    static async month(organizationId: string, month: string): Promise<MonthResult> {
        if (!isMonth(month)) throw new Error('FINANCE_INVALID_PERIOD');
        const { data, error } = await createAdminClient().rpc('finance_month_result', { p_org: organizationId, p_month: `${month}-01` });
        if (error) throw new Error('FINANCE_UNAVAILABLE');
        return monthResult(month, data);
    }

    static async cashYear(organizationId: string, year: number): Promise<CashMonth[]> {
        const { data, error } = await createAdminClient().rpc('finance_cash_year', { p_org: organizationId, p_year: year });
        if (error) throw new Error('FINANCE_UNAVAILABLE');
        return cashMonths(data);
    }
}
