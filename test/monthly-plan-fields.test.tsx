import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock('../src/app/(dashboard)/settings/payment-policy-actions', () => ({ assignPaymentPolicy: vi.fn(), getPatientPaymentPolicy: vi.fn() }));
vi.mock('../src/components/leads/MonthlyDueDay', () => ({ MonthlyDueDay: () => <p>due-day</p> }));
vi.mock('../src/components/leads/MonthlyWhatsAppConsent', () => ({ MonthlyWhatsAppConsent: () => <p>whatsapp-billing</p> }));
import { MonthlyPlanFields } from '../src/components/leads/PatientPaymentPolicy';
import { hasMonthlyPlan } from '../src/config/payment';

describe('monthly fields on the patient record', () => {
    it('treats only a monthly plan as monthly', () => {
        for (const trigger of [undefined, null, 'after_session', 'booking', 'weekly']) {
            expect(hasMonthlyPlan({ policiesActive: true, trigger, method: 'Mensal' })).toBe(false);
        }
        expect(hasMonthlyPlan({ policiesActive: true, trigger: 'monthly' })).toBe(true);
        for (const method of [undefined, null, '', 'No agendamento']) {
            expect(hasMonthlyPlan({ policiesActive: false, method })).toBe(false);
        }
        expect(hasMonthlyPlan({ policiesActive: false, method: ' Mensal ' })).toBe(true);
    });

    it('renders nothing monthly without a monthly plan', () => {
        expect(renderToStaticMarkup(<MonthlyPlanFields leadId="synthetic" monthly={false} showDueDay showWhatsApp />)).toBe('');
        const html = renderToStaticMarkup(<MonthlyPlanFields leadId="synthetic" monthly showDueDay showWhatsApp />);
        expect(html).toContain('due-day');
        expect(html).toContain('whatsapp-billing');
    });
});
