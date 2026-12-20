import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { WeeklyDaySelect } from '../src/components/settings/PaymentPolicies';

describe('weekly policy editor', () => {
    it('preselects Monday when no weekday is supplied', () => {
        const html = renderToStaticMarkup(<WeeklyDaySelect value={null} onChange={() => {}} />);
        expect(html).toContain('<option value="1" selected="">Segunda-feira</option>');
    });
});
