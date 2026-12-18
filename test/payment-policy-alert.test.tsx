import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/components/leads/PatientPaymentPolicy', () => ({ PatientPaymentPolicy: () => <span>Escolher política</span> }));
import { MissingPaymentPolicies } from '../src/components/financeiro/MissingPaymentPolicies';

describe('finance warning for patients without a policy', () => {
    it('lists patients and provides assignment only to users allowed to edit leads', () => {
        const patients = [{ lead_id: 'synthetic', patient_name: 'Paciente sintético' }];
        const editor = renderToStaticMarkup(<MissingPaymentPolicies patients={patients} canEdit />);
        expect(editor).toContain('Paciente sintético');
        expect(editor).toContain('não geram cobrança');
        expect(editor).toContain('Escolher política');
        const viewer = renderToStaticMarkup(<MissingPaymentPolicies patients={patients} canEdit={false} />);
        expect(viewer).not.toContain('Escolher política');
        expect(renderToStaticMarkup(<MissingPaymentPolicies patients={[]} canEdit />)).toBe('');
    });
});
