import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
    DEFAULT_LEAD_FUNNEL,
    LEAD_FUNNEL_PRESETS,
    LEAD_FUNNEL_PRESET_DEFINITIONS,
    LEAD_STAGE_LABEL_MAX_LENGTH,
    LEAD_STATUS_CONVERTED,
    lossReasonFor,
    leadCompanyFor,
    missingLeadFields,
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

    it('offers the patient journey promised to the clinic, with exit reasons', () => {
        const clinic = resolveLeadFunnel({ preset: 'psychology_clinic' });
        expect(clinic.stages.map((s) => s.label)).toEqual([
            'Novo contato', 'Em atendimento', 'Triagem', 'Avaliação agendada', 'Em acompanhamento',
            'Encerrado / alta', 'Reativação autorizada', 'Não agendou',
        ]);
        expect(clinic.stages.find((s) => s.kind === 'won')?.label).toBe('Em acompanhamento');
        expect(clinic.lossReasons).toEqual(expect.arrayContaining(['Sem horário adequado', 'Solicitou valores', 'Vai avaliar', 'Sem resposta', 'Convênio não atendido', 'Desistência', 'Outro']));
    });

    it('keeps stored keys shared so switching presets never orphans the conversion status', () => {
        for (const id of LEAD_FUNNEL_PRESETS) {
            const stages = LEAD_FUNNEL_PRESET_DEFINITIONS[id].stages;
            const keys = stages.map((s) => s.key);
            expect(new Set(keys).size).toBe(keys.length);
            expect(keys[0]).toBe('Novo');
            expect(stages.find((s) => s.kind === 'won')?.key).toBe(LEAD_STATUS_CONVERTED);
            expect(stages.filter((s) => s.kind === 'lost')).toHaveLength(1);
            expect(LEAD_FUNNEL_PRESET_DEFINITIONS[id].lossReasons).toContain('Outro');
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
            labels: { 'Avaliação agendada': '  Primeira   sessão  marcada ', Novo: 'Novo contato', Qualificado: 'x', __proto__: 'y', 'Em Contato': 7 },
        });
        expect(stored).toEqual({ preset: 'psychology_clinic', labels: { 'Avaliação agendada': 'Primeira sessão marcada' } });
        expect(sanitizeLeadFunnelSettings({ preset: 'psychology_clinic', contactModel: 'person' })).toEqual({ preset: 'psychology_clinic', labels: {} });
        expect(sanitizeLeadFunnelSettings({ preset: 'generic', contactModel: 'person' }).contactModel).toBe('person');
        expect(sanitizeLeadFunnelSettings({ contactModel: 'robot' })).toEqual({ preset: 'generic', labels: {} });
        expect(resolveLeadFunnel(stored).stages[3].label).toBe('Primeira sessão marcada');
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
        expect(leadStageKeyFor(DEFAULT_LEAD_FUNNEL, 'Avaliação agendada')).toBe('Novo');
        expect(leadStageLabel(clinic, 'Convertido')).toBe('Em acompanhamento');
    });

    it('groups every lead exactly once', () => {
        const leads = [
            { id: '1', status: 'Novo' }, { id: '2', status: 'Avaliação agendada' }, { id: '3', status: 'Desqualificado' },
            { id: '4', status: 'Convertido' }, { id: '5', status: 'algo antigo' },
        ];
        const columns = groupLeadsByStage(clinic, leads);
        expect(Object.keys(columns)).toEqual(clinic.stages.map((s) => s.key));
        expect(Object.values(columns).flat()).toHaveLength(leads.length);
        expect(columns.Novo.map((l) => l.id)).toEqual(['1', '5']);
        expect(columns.Perdido.map((l) => l.id)).toEqual(['3']);
    });

    it('accepts only columns of the funnel as move targets', () => {
        expect(isLeadStageKey(clinic, 'Triagem')).toBe(true);
        expect(isLeadStageKey(DEFAULT_LEAD_FUNNEL, 'Triagem')).toBe(false);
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

describe('lead contact model: companies (B2B) or individuals', () => {
    it('clinic leads are individuals and B2B stays the default', () => {
        expect(DEFAULT_LEAD_FUNNEL.contactModel).toBe('company');
        expect(resolveLeadFunnel({ preset: 'psychology_clinic' }).contactModel).toBe('person');
        expect(resolveLeadFunnel({ preset: 'psychology_clinic', contactModel: 'company' }).contactModel).toBe('company');
        expect(resolveLeadFunnel({ preset: 'generic', contactModel: 'person' }).contactModel).toBe('person');
    });

    it('requires name and phone for individuals, and company, contact and e-mail for B2B', () => {
        expect(missingLeadFields('person', { contact_name: 'Ana', phone: '11 98888-1111' })).toEqual([]);
        expect(missingLeadFields('person', { contact_name: 'Ana', phone: '  ', email: 'a@x.com', company: 'X' })).toEqual(['Telefone/WhatsApp']);
        expect(missingLeadFields('company', { company: 'X', contact_name: 'Ana', email: 'a@x.com' })).toEqual([]);
        expect(missingLeadFields('company', { contact_name: 'Ana', phone: '11 98888-1111' })).toEqual(['Empresa', 'E-mail']);
    });

    it('checks only the fields an update sends', () => {
        expect(missingLeadFields('person', { status: 'Novo' } as never, true)).toEqual([]);
        expect(missingLeadFields('person', { phone: '' }, true)).toEqual(['Telefone/WhatsApp']);
    });

    it('stores the person name as company only when no company was given (column is NOT NULL)', () => {
        expect(leadCompanyFor('person', { contact_name: ' Ana Souza ', company: '' })).toBe('Ana Souza');
        expect(leadCompanyFor('person', { contact_name: 'Ana', company: 'Empresa X' })).toBe('Empresa X');
        expect(leadCompanyFor('company', { contact_name: 'Ana', company: '' })).toBe('');
    });

    it('the server enforces the contact model on create and update', () => {
        const actions = read('src/app/(dashboard)/leads/actions.ts');
        expect(actions).toMatch(/createLead[\s\S]*applyContactModel\(organizationId, lead, false\)/);
        expect(actions).toMatch(/updateLead[\s\S]*applyContactModel\(organizationId, updates, true\)/);
    });
});

describe('exit reasons', () => {
    const clinic = resolveLeadFunnel({ preset: 'psychology_clinic' });
    it('keeps a reason only on the lost column and only from the funnel list', () => {
        expect(lossReasonFor(clinic, 'Perdido', ' Solicitou valores ')).toBe('Solicitou valores');
        expect(lossReasonFor(clinic, 'Perdido', 'qualquer texto')).toBeNull();
        expect(lossReasonFor(clinic, 'Triagem', 'Solicitou valores')).toBeNull();
        expect(lossReasonFor(clinic, 'Perdido', null)).toBeNull();
        expect(lossReasonFor(DEFAULT_LEAD_FUNNEL, 'Perdido', 'Sem horário adequado')).toBeNull();
    });
    it('the server stores the sanitized reason with the move', () => {
        expect(read('src/app/(dashboard)/leads/actions.ts')).toMatch(/lost_reason: lossReasonFor\(funnel, status, lostReason\)/);
        expect(read('supabase/migrations/20261129000000_platform_lead_journey.sql')).toMatch(/ALTER TABLE public\.leads ADD COLUMN IF NOT EXISTS lost_reason text;/);
    });
});

describe('lead drawer: tasks, notes and origin details', () => {
    it('adds origin, unit and lead tasks through one additive migration', () => {
        const sql = read('supabase/migrations/20261129000000_platform_lead_journey.sql');
        for (const column of ['utm_source', 'utm_medium', 'utm_campaign', 'utm_content', 'unit']) {
            expect(sql).toContain(`ADD COLUMN IF NOT EXISTS ${column} text`);
        }
        expect(sql).toContain('ALTER TABLE public.activities ADD COLUMN IF NOT EXISTS lead_id uuid;');
        expect(sql).toMatch(/REFERENCES public\.leads\(id\) ON DELETE SET NULL/);
        expect(sql).not.toMatch(/\bDROP\b|DELETE FROM|^\s*UPDATE\b/m);
    });

    it('task and note writes need leads:edit and stay inside the caller organization', () => {
        const actions = read('src/app/(dashboard)/leads/actions.ts');
        for (const fn of ['createLeadTask', 'setLeadTaskDone', 'saveLeadNotes']) {
            expect(actions).toMatch(new RegExp(`export async function ${fn}[\\s\\S]*?requirePermission\\('leads:edit'\\)`));
        }
        const service = read('src/services/LeadService.ts');
        for (const fn of ['getLeadTasks', 'createLeadTask', 'setLeadTaskDone']) {
            expect(service).toMatch(new RegExp(`static async ${fn}\\([\\s\\S]*?assertLeadInOrganization\\(organizationId, leadId\\)`));
        }
        expect(service).toMatch(/setLeadTaskDone[\s\S]*\.eq\('lead_id', leadId\)\.eq\('organization_id', organizationId\)/);
    });

    it('the drawer never invents history: it shows only stored events', () => {
        const drawer = read('src/components/leads/LeadDrawer.tsx');
        expect(drawer).toContain('Lead criado');
        expect(drawer).toContain('Não registre informações clínicas');
    });
});
