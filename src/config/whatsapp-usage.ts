/**
 * Meta's price labels of the messages of a month. Since 2026-10-01 service
 * messages are charged after a free monthly allowance per business number.
 */
export const WHATSAPP_FREE_SERVICE_PER_MONTH = 1000;

export const WHATSAPP_CATEGORY_LABELS: Record<string, string> = {
    service: 'Atendimento', utility: 'Utilidade', marketing: 'Marketing', marketing_lite: 'Marketing',
    authentication: 'Autenticação', 'authentication-international': 'Autenticação', referral_conversion: 'Anúncio',
};

export interface WhatsAppChargeRow { category: string; pricing_type: string; subtype: string | null }

export interface WhatsAppChargeSummary {
    charged: number;
    chargedByCategory: Array<{ label: string; count: number }>;
    /** Service messages that used the free monthly allowance. */
    freeAllowanceUsed: number;
    otherFree: number;
}

export interface WhatsAppMonthUsage extends WhatsAppChargeSummary { month: string; sent: number; received: number }

export function summarizeWhatsAppCharges(rows: readonly WhatsAppChargeRow[]): WhatsAppChargeSummary {
    const byCategory = new Map<string, number>();
    let charged = 0;
    let freeAllowanceUsed = 0;
    let otherFree = 0;
    for (const row of rows) {
        if (row.pricing_type === 'regular') {
            charged++;
            const label = WHATSAPP_CATEGORY_LABELS[row.category] ?? 'Outras';
            byCategory.set(label, (byCategory.get(label) ?? 0) + 1);
        } else if (row.subtype === 'free_tier') freeAllowanceUsed++;
        else otherFree++;
    }
    return {
        charged, freeAllowanceUsed, otherFree,
        chargedByCategory: [...byCategory].map(([label, count]) => ({ label, count })).sort((a, b) => b.count - a.count || a.label.localeCompare(b.label)),
    };
}
