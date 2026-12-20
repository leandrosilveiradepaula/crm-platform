import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { PlanFields, WeeklyDaySelect } from '../src/components/settings/PaymentPolicies';
import type { PaymentPolicyInput } from '../src/services/PaymentPolicyService';

const plan: PaymentPolicyInput = { id: null, name: 'Plano', trigger_kind: 'periodic', scope: 'all_open', interval_count: 1, interval_unit: 'months', weekday: null, monthly_day: 5, due_offset_days: 0, active: true };
const fields = (patch: Partial<PaymentPolicyInput>, locked = false) => renderToStaticMarkup(<PlanFields value={{ ...plan, ...patch }} locked={locked} onChange={() => {}} />);

describe('weekly policy editor', () => {
    it('preselects Monday when no weekday is supplied', () => {
        const html = renderToStaticMarkup(<WeeklyDaySelect value={null} onChange={() => {}} />);
        expect(html).toContain('<option value="1" selected="">Segunda-feira</option>');
    });
});

describe('plan editor fields', () => {
    it('shows the day that fits the unit, and no frequency for event charges', () => {
        expect(fields({})).toContain('id="policy-day"');
        expect(fields({})).not.toContain('id="policy-weekday"');
        expect(fields({ interval_unit: 'weeks', weekday: 2, monthly_day: null })).toContain('id="policy-weekday"');
        for (const unit of ['days', 'consultations'] as const) {
            const html = fields({ interval_unit: unit, monthly_day: null });
            expect(html).toContain('id="policy-interval"');
            expect(html).not.toContain('id="policy-day"');
            expect(html).not.toContain('id="policy-weekday"');
        }
        const event = fields({ trigger_kind: 'booking', scope: 'triggering_appointment', interval_count: null, interval_unit: null, monthly_day: null });
        expect(event).not.toContain('id="policy-interval"');
        expect(event).toContain('Só a consulta que disparou');
        expect(fields({})).not.toContain('Só a consulta que disparou');
        expect(event).toContain('id="policy-due"');
    });

    it('locks when, what and how often of a plan with patients, keeping day and due date editable', () => {
        const html = fields({}, true);
        for (const id of ['policy-trigger', 'policy-scope', 'policy-interval']) expect(html).toMatch(new RegExp(`<(select|input)[^>]*id="${id}"[^>]*disabled=""|<(select|input)[^>]*disabled=""[^>]*id="${id}"`));
        for (const id of ['policy-day', 'policy-due']) expect(html.match(new RegExp(`<input[^>]*id="${id}"[^>]*>`))?.[0]).not.toContain('disabled=""');
    });

    it('treats no plan as special', () => {
        for (const patch of [{}, { due_offset_days: 3 }, { interval_count: 2 }, { interval_unit: 'weeks' as const, weekday: 1, monthly_day: null }]) {
            expect(fields(patch)).not.toContain('Por enquanto');
        }
    });
});
