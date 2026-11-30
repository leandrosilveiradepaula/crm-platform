import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolveLeadFunnel } from '../src/config/lead-funnel';
import { computeLeadJourneyReport, isLeadReportPeriod, leadReportCutoff, type LeadReportEvent, type LeadReportLead } from '../src/config/lead-journey-report';

const funnel = resolveLeadFunnel({ preset: 'psychology_clinic' });
const t = (day: number, hour = 12) => new Date(Date.UTC(2026, 10, day, hour)).toISOString();
const lead = (id: string, status: string, patch: Partial<LeadReportLead> = {}): LeadReportLead => ({
    id, status, source: 'Instagram', owner_id: null, lost_reason: null, created_at: t(1), ...patch,
});
const created = (leadId: string, status: string, day = 1): LeadReportEvent => ({ lead_id: leadId, kind: 'created', from_status: null, to_status: status, created_at: t(day) });
const stage = (leadId: string, from: string, to: string, day: number): LeadReportEvent => ({ lead_id: leadId, kind: 'stage', from_status: from, to_status: to, created_at: t(day) });

describe('lead journey report', () => {
    const leads = [
        lead('a', 'Convertido', { owner_id: 'u1' }),
        lead('b', 'Perdido', { lost_reason: 'Sem horário adequado', source: 'Indicação' }),
        lead('c', 'Triagem', { owner_id: 'u1' }),
        lead('d', 'Encerrado', { source: null }),
        lead('e', 'Perdido'),
    ];
    const events = [
        created('a', 'Novo'), stage('a', 'Novo', 'Em Contato', 2), stage('a', 'Em Contato', 'Triagem', 4), stage('a', 'Triagem', 'Avaliação agendada', 5), stage('a', 'Avaliação agendada', 'Convertido', 9),
        created('b', 'Novo'), stage('b', 'Novo', 'Em Contato', 3), stage('b', 'Em Contato', 'Perdido', 4),
        created('c', 'Novo'), stage('c', 'Novo', 'Triagem', 2),
        created('d', 'Novo'), stage('d', 'Novo', 'Convertido', 2), stage('d', 'Convertido', 'Encerrado', 20),
    ];
    const report = computeLeadJourneyReport(funnel, '90', leads, events, new Map([['u1', 'Marina']]));
    const byStage = Object.fromEntries(report.stages.map((item) => [item.key, item]));

    it('counts the period, the end of the journey and exits', () => {
        expect(report.total).toBe(5);
        expect(report.open).toBe(1);
        expect(report.won).toBe(2); // a is in the won column; d went through it before being discharged
        expect(report.lost).toBe(2);
        expect(report.wonRate).toBe(40);
        expect(report.historyMissing).toBe(false);
    });

    it('counts every stage a lead went through, not only where it is now', () => {
        expect(byStage['Novo'].reached).toBe(4);
        expect(byStage['Em Contato'].reached).toBe(2);
        expect(byStage['Triagem'].reached).toBe(2);
        expect(byStage['Convertido'].reached).toBe(2);
        expect(byStage['Convertido'].current).toBe(1);
        expect(byStage['Perdido'].reached).toBe(2);
        expect(byStage['Novo'].share).toBe(80);
    });

    it('measures the median time of finished stays only', () => {
        expect(byStage['Novo'].medianDays).toBe(1); // a 1, b 2, c 1, d 1
        expect(byStage['Novo'].measured).toBe(4);
        expect(byStage['Em Contato'].medianDays).toBe(1.5); // a 2, b 1
        expect(byStage['Triagem'].medianDays).toBe(1); // c has not left yet
        expect(byStage['Convertido'].medianDays).toBe(18);
        expect(byStage['Reativação autorizada'].medianDays).toBeNull();
    });

    it('groups by origin, owner and exit reason', () => {
        expect(report.sources[0]).toMatchObject({ label: 'Instagram', leads: 3, won: 1 });
        expect(report.sources.find((row) => row.label === 'Sem origem')).toMatchObject({ leads: 1, won: 1, rate: 100 });
        expect(report.owners[0]).toMatchObject({ label: 'Sem responsável', leads: 3 });
        expect(report.owners.find((row) => row.label === 'Marina')).toMatchObject({ leads: 2, won: 1, rate: 50 });
        expect(report.reasons).toEqual([{ reason: 'Sem horário adequado', count: 1 }, { reason: 'Sem motivo registrado', count: 1 }]);
    });

    it('works for leads that have no history yet', () => {
        const legacy = computeLeadJourneyReport(funnel, 'all', [lead('x', 'Triagem')], [], new Map());
        expect(legacy.historyMissing).toBe(true);
        expect(legacy.stages.find((item) => item.key === 'Triagem')?.reached).toBe(1);
        expect(computeLeadJourneyReport(funnel, '30', [], [], new Map())).toMatchObject({ total: 0, wonRate: null, historyMissing: false });
    });

    it('accepts only known periods', () => {
        expect(isLeadReportPeriod('90')).toBe(true);
        expect(isLeadReportPeriod('7')).toBe(false);
        expect(leadReportCutoff('all')).toBeNull();
        expect(leadReportCutoff('30', Date.UTC(2026, 10, 30))).toBe(new Date(Date.UTC(2026, 9, 31)).toISOString());
    });
});

describe('lead journey report boundaries', () => {
    const service = readFileSync('src/services/LeadService.ts', 'utf8');
    const actions = readFileSync('src/app/(dashboard)/leads/actions.ts', 'utf8');

    it('reads only the caller organization, paged', () => {
        const data = service.slice(service.indexOf('static async getJourneyReportData'), service.indexOf('static async exportLeadData'));
        expect(data.match(/\.eq\('organization_id', organizationId\)/g)?.length).toBe(2);
        expect(data).toContain('.range(from, from + page - 1)');
        expect(actions).toMatch(/getLeadJourneyReport[\s\S]*?requireSessionContext\(\)[\s\S]*?isLeadReportPeriod\(period\)/);
    });
});
