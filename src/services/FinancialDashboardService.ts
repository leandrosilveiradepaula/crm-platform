import { monthBounds, owedSummary, payoutSummary, planSummary, receivedSummary, type OwedSummary, type PayoutSummary, type PlanSummary, type ReceivedSummary } from '@/config/finance-dashboard';
import { MonthlyBillingPreviewService } from './MonthlyBillingPreviewService';
import { PaymentLedgerService } from './PaymentLedgerService';
import { PlanReceivableService } from './PlanReceivableService';
import { ProfessionalPayoutService } from './ProfessionalPayoutService';

export type DashboardBlock<T> = { ok: true; value: T } | { ok: false };
export type FinancialDashboard = {
    month: string; today: string; timeZone: string;
    received: DashboardBlock<ReceivedSummary>;
    owed: DashboardBlock<OwedSummary & { reviewCount: number; reviewCents: number; complete: boolean }>;
    plans: DashboardBlock<PlanSummary>;
    payouts: DashboardBlock<PayoutSummary & { enabled: boolean }>;
};

const localDate = (instant: number | string, timeZone: string) =>
    new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(instant));

const settle = async <T,>(work: () => Promise<T>): Promise<DashboardBlock<T>> => {
    try { return { ok: true, value: await work() }; } catch { return { ok: false }; }
};

/** Read-only view over the services that own each flow. A block that fails shows as unavailable without hiding the others. Callers check `billing:view`. */
export class FinancialDashboardService {
    static async report(organizationId: string, month: string, now = Date.now()): Promise<FinancialDashboard> {
        const timeZone = await PaymentLedgerService.timeZone(organizationId).catch(() => 'America/Sao_Paulo');
        const today = localDate(now, timeZone);
        const { from, to } = monthBounds(month);
        const [received, owed, plans, payouts] = await Promise.all([
            settle(async () => receivedSummary((await PaymentLedgerService.report(organizationId, { from, to }, timeZone)).totals)),
            settle(async () => {
                const preview = await MonthlyBillingPreviewService.preview(organizationId, now);
                const reviews = preview.reviews;
                return { ...owedSummary(preview.patients, today), reviewCount: reviews.length, reviewCents: reviews.reduce((sum, item) => sum + item.amountCents, 0), complete: preview.complete };
            }),
            settle(async () => planSummary((await PlanReceivableService.report(organizationId, { from, to })).totals)),
            settle(async () => {
                const report = await ProfessionalPayoutService.report(organizationId);
                return { ...payoutSummary(report.rows, today, (paidAt) => localDate(paidAt, timeZone).slice(0, 7) === month), enabled: report.settings.enabled };
            }),
        ]);
        return { month, today, timeZone, received, owed, plans, payouts };
    }
}
