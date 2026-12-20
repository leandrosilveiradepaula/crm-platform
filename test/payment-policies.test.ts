import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { DEFAULT_PAYMENT_SETTINGS, paymentAgentNote } from '../src/config/payment';

describe('payment policies in assistant instructions', () => {
    it('lists only active policy names after activation and preserves the legacy note before activation', () => {
        const active = paymentAgentNote(DEFAULT_PAYMENT_SETTINGS, ['Mensal', 'Semanal']);
        expect(active).toContain('Políticas de pagamento disponíveis: Mensal; Semanal.');
        expect(active).not.toContain('Ao final de cada consulta');
        expect(paymentAgentNote(DEFAULT_PAYMENT_SETTINGS, [])).not.toContain('Formas de pagamento aceitas');
        expect(paymentAgentNote(DEFAULT_PAYMENT_SETTINGS)).toContain('Ao final de cada consulta');
    });
});

    it('omits the payment note when policy lookup fails in both assistant paths', () => {
        for (const path of ['src/services/WhatsAppService.ts', 'src/app/(dashboard)/settings/actions.ts']) {
            const source = readFileSync(path, 'utf8');
            expect(source).toContain('PaymentService.policyNames(organizationId).catch(() => undefined)');
            expect(source).toMatch(/payment && policyNames !== undefined \?[^\n]*paymentAgentNote\(payment, policyNames\)/);
        }
    });
