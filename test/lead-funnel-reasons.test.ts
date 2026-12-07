import { describe, expect, it } from 'vitest';
import { cleanLeadReasons, lossReasonFor, resolveLeadFunnel, sanitizeLeadFunnelSettings, leadInactivityRule } from '../src/config/lead-funnel';

describe('Lead reasons set by the organization', () => {
    it('replace the model lists, keep "Outro" at the end and drop repeats', () => {
        const stored = sanitizeLeadFunnelSettings({
            preset: 'psychology_clinic',
            lossReasons: ['Agenda lotada', ' agenda lotada ', '', 'Sem resposta', 'Outro', 42],
            endReasons: ['Abandono de tratamento', 'Inadimplência'],
        });
        expect(stored.lossReasons).toEqual(['Agenda lotada', 'Sem resposta', 'Outro']);
        expect(stored.endReasons).toEqual(['Abandono de tratamento', 'Inadimplência', 'Outro']);
        const funnel = resolveLeadFunnel(stored);
        expect(funnel.lossReasons).toEqual(['Agenda lotada', 'Sem resposta', 'Outro']);
        expect(lossReasonFor(funnel, 'Perdido', 'Agenda lotada')).toBe('Agenda lotada');
        expect(lossReasonFor(funnel, 'Perdido', 'Sem horário adequado')).toBeNull();
        expect(leadInactivityRule({ ...funnel, inactivityDays: 5 })?.reason).toBe('Sem resposta');
    });

    it('fall back to the model when empty, equal to it, or the model has no end stage', () => {
        const model = resolveLeadFunnel({ preset: 'psychology_clinic' });
        expect(cleanLeadReasons([], model.lossReasons)).toBeNull();
        expect(cleanLeadReasons(model.lossReasons, model.lossReasons)).toBeNull();
        expect(sanitizeLeadFunnelSettings({ preset: 'psychology_clinic', lossReasons: [] })).not.toHaveProperty('lossReasons');
        expect(sanitizeLeadFunnelSettings({ preset: 'generic', endReasons: ['X'] })).not.toHaveProperty('endReasons');
        const many = cleanLeadReasons(Array.from({ length: 50 }, (_, i) => `Motivo ${i}`), []);
        expect(many).toHaveLength(30);
        expect(many?.at(-1)).toBe('Outro');
    });
});
