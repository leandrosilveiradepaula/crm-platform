import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
    DEFAULT_LEAD_FUNNEL,
    LEAD_FUNNEL_PRESETS,
    LEAD_FUNNEL_PRESET_DEFINITIONS,
    LEAD_STAGE_LABEL_MAX_LENGTH,
    LEAD_STATUS_CONVERTED,
    groupLeadsByStage,
    isLeadStageKey,
    leadStageKeyFor,
    leadStageLabel,
    resolveLeadFunnel,
    sanitizeLeadFunnelSettings,
} from '../src/config/lead-funnel';
import { VOCABULARY_PRESET_DEFINITIONS, resolveVocabulary } from '../src/config/vocabulary';
import { whatsappDigits } from '../src/utils/whatsapp';

const read = (f: string) => readFileSync(f, 'utf8');

describe('lead funnel presets', () => {
    it('defaults every organization to the neutral commercial funnel', () => {
        expect(DEFAULT_LEAD_FUNNEL.preset).toBe('generic');
        expect(resolveLeadFunnel({ preset: 'unknown' }).preset).toBe('generic');
        expect(DEFAULT_LEAD_FUNNEL.stages.map((s) => s.key)).toEqual(['Novo', 'Em Contato', 'Qualificado', 'Convertido', 'Perdido']);
    });

    it('offers a psychology clinic funnel from campaign lead to closed patient', () => {
        const clinic = resolveLeadFunnel({ preset: 'psychology_clinic' });
        expect(clinic.stages.map((s) => s.label)).toEqual([
            'Novo lead', 'Em conversa', 'Consulta agendada', 'Consulta realizada', 'Paciente fechado', 'Não seguiu',
        ]);
    });

    it('keeps stored keys shared so switching presets never orphans the conversion status', () => {
        for (const id of LEAD_FUNNEL_PRESETS) {
            const stages = LEAD_FUNNEL_PRESET_DEFINITIONS[id].stages;
            const keys = stages.map((s) => s.key);
            expect(new Set(keys).size).toBe(keys.length);
            expect(keys[0]).toBe('Novo');
            expect(stages.find((s) => s.kind === 'won')?.key).toBe(LEAD_STATUS_CONVERTED);
            expect(stages.filter((s) => s.kind === 'lost')).toHaveLength(1);
            for (const stage of stages) {
                expect(stage.label.trim()).not.toBe('');
                expect(stage.label.length).toBeLessThanOrEqual(LEAD_STAGE_LABEL_MAX_LENGTH);
            }
        }
        // LeadService still stores the conversion value used by every funnel.
        expect(read('src/services/LeadService.ts')).toContain("status: 'Convertido'");
    });

    it('presets contain no customer name: verticals are configuration, not a tenant', () => {
        const text = JSON.stringify([LEAD_FUNNEL_PRESET_DEFINITIONS, VOCABULARY_PRESET_DEFINITIONS]);
        expect(text).not.toMatch(/winnicott|infodive/i);
    });
});

describe('lead funnel settings are sanitized', () => {
    it('keeps only label overrides for the chosen preset keys', () => {
        const stored = sanitizeLeadFunnelSettings({
            preset: 'psychology_clinic',
            labels: { 'Consulta agendada': '  Primeira   sessão  marcada ', Novo: 'Novo lead', Qualificado: 'x', __proto__: 'y', 'Em Contato': 7 },
        });
        expect(stored).toEqual({ preset: 'psychology_clinic', labels: { 'Consulta agendada': 'Primeira sessão marcada' } });
        expect(resolveLeadFunnel(stored).stages[2].label).toBe('Primeira sessão marcada');
        expect(sanitizeLeadFunnelSettings(stored)).toEqual(stored);
    });

    it('strips control characters, caps length and tolerates malformed values', () => {
        const stored = sanitizeLeadFunnelSettings({ labels: { Novo: 'Ent\u0000rada\n', Perdido: 'x'.repeat(200) } });
        expect(stored.labels.Novo).toBe('Ent rada');
        expect(stored.labels.Perdido).toHaveLength(LEAD_STAGE_LABEL_MAX_LENGTH);
        for (const value of [undefined, null, 'generic', 3, [], { labels: 'x' }, { labels: [] }]) {
            expect(sanitizeLeadFunnelSettings(value)).toEqual({ preset: 'generic', labels: {} });
        }
    });
});

describe('leads land in a column without data being rewritten', () => {
    const clinic = resolveLeadFunnel({ preset: 'psychology_clinic' });

    it('maps aliases, blanks and steps of other presets to a visible column', () => {
        expect(leadStageKeyFor(clinic, 'Desqualificado')).toBe('Perdido');
        expect(leadStageKeyFor(clinic, null)).toBe('Novo');
        expect(leadStageKeyFor(clinic, 'Qualificado')).toBe('Novo');
        expect(leadStageKeyFor(DEFAULT_LEAD_FUNNEL, 'Consulta agendada')).toBe('Novo');
        expect(leadStageLabel(clinic, 'Convertido')).toBe('Paciente fechado');
    });

    it('groups every lead exactly once', () => {
        const leads = [
            { id: '1', status: 'Novo' }, { id: '2', status: 'Consulta agendada' }, { id: '3', status: 'Desqualificado' },
            { id: '4', status: 'Convertido' }, { id: '5', status: 'algo antigo' },
        ];
        const columns = groupLeadsByStage(clinic, leads);
        expect(Object.keys(columns)).toEqual(clinic.stages.map((s) => s.key));
        expect(Object.values(columns).flat()).toHaveLength(leads.length);
        expect(columns.Novo.map((l) => l.id)).toEqual(['1', '5']);
        expect(columns.Perdido.map((l) => l.id)).toEqual(['3']);
    });

    it('accepts only columns of the funnel as move targets', () => {
        expect(isLeadStageKey(clinic, 'Consulta realizada')).toBe(true);
        expect(isLeadStageKey(DEFAULT_LEAD_FUNNEL, 'Consulta realizada')).toBe(false);
        expect(isLeadStageKey(clinic, 'Desqualificado')).toBe(false);
        expect(isLeadStageKey(clinic, { key: 'Novo' })).toBe(false);
    });
});

describe('server boundaries of the lead board', () => {
    it('moves a lead only with leads:edit and only to a column of the caller organization funnel', () => {
        const actions = read('src/app/(dashboard)/leads/actions.ts');
        expect(actions).toMatch(/export async function updateLeadStage[\s\S]*requirePermission\('leads:edit'\)[\s\S]*getLeadFunnelSettings\(organizationId\)[\s\S]*isLeadStageKey\(funnel, status\)/);
    });

    it('saves the funnel through an audited, organization-scoped action', () => {
        const settings = read('src/app/(dashboard)/settings/actions.ts');
        expect(settings).toMatch(/export async function saveLeadFunnelSettings[\s\S]*requireAuditedAdminAction\('lead_funnel\.save'\)/);
        expect(read('src/lib/admin-audit.ts')).toContain("'lead_funnel.save': 'settings:configure_pipeline'");
        expect(read('src/services/SettingsService.ts')).toMatch(/key: 'lead_funnel',\s*value,\s*organization_id: organizationId/);
    });

    it('lead updates cannot move a lead to another organization', () => {
        expect(read('src/services/LeadService.ts')).toMatch(/updateLead[\s\S]*organization_id: _org[\s\S]*\.eq\('organization_id', organizationId\)/);
    });
});

describe('clinic vocabulary', () => {
    it('words sessions and plans without changing stored categories', () => {
        const v = resolveVocabulary({ preset: 'psychology_clinic' });
        expect(v.lineService).toBe('Sessões e atendimentos');
        expect(v.supplier).toBe('Convênio');
        expect(v.proposalTitle).toBe('Plano de Atendimento');
        expect(v.dealLineCategories).toEqual(['Serviço', 'Licenciamento', 'Produto']);
    });
});

describe('WhatsApp shortcut on lead cards', () => {
    it('builds wa.me digits and adds the Brazilian country code when missing', () => {
        expect(whatsappDigits('(11) 98765-4321')).toBe('5511987654321');
        expect(whatsappDigits('+55 21 3333-4444')).toBe('552133334444');
        expect(whatsappDigits('12345')).toBeNull();
        expect(whatsappDigits(null)).toBeNull();
    });
});
