import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {} }) }));
import { MissingPaymentPolicies } from '../src/components/financeiro/MissingPaymentPolicies';

describe('finance warning for patients without a policy', () => {
    it('lists patients and provides assignment only to users allowed to edit leads', () => {
        const patients = [{ lead_id: 'synthetic', patient_name: 'Paciente sintético', previous_method: 'Outro', openCount: 2, totalCents: null }];
        const editor = renderToStaticMarkup(<MissingPaymentPolicies patients={patients} total={1} page={1} policies={[]} canEdit />);
        expect(editor).toContain('Paciente sintético');
        expect(editor).toContain('não geram cobrança');
        expect(editor).toContain('Escolher política');
        expect(editor).toContain('Política de Paciente sintético');
        expect(editor).toContain('Valor indisponível');
        const viewer = renderToStaticMarkup(<MissingPaymentPolicies patients={patients} total={1} page={1} policies={[]} canEdit={false} />);
        expect(viewer).not.toContain('Escolher política');
        expect(renderToStaticMarkup(<MissingPaymentPolicies patients={[]} total={0} page={1} policies={[]} canEdit />)).toBe('');
    });
});
