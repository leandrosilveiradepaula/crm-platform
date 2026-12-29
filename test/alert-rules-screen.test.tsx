import React from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@/app/(dashboard)/settings/alert-rule-actions', () => ({
    listAlertRules: vi.fn(), saveAlertRule: vi.fn(), deleteAlertRule: vi.fn(), previewAlertRule: vi.fn(),
}));
vi.mock('sonner', () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { AlertRuleForm, AlertRuleList, AlertRulesSettings, previewText } from '../src/components/settings/AlertRulesSettings';
import {
    alertRuleAudienceText, alertRuleSentence, alertRuleToInput, emptyAlertRuleInput, minutesText, type AlertRule,
} from '../src/config/alert-rules';

const source = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const RULE: AlertRule = { id: '22222222-2222-4222-8222-222222222222', kind: 'missed_streak', threshold: 2, windowDays: null, audience: ['vendedor', 'manager'], severity: 'urgent', escalateMinutes: 240, enabled: true };

describe('rule wording', () => {
    it('says each rule in the clinic words', () => {
        expect(alertRuleSentence('missed_streak', 2)).toBe('Quando o paciente faltar 2 vezes seguidas');
        expect(alertRuleSentence('absent_days', 1)).toContain('1 dia sem vir');
        expect(alertRuleSentence('receipt_waiting', 1)).toBe('Quando um comprovante Pix esperar 1 hora sem conferência');
        expect(alertRuleSentence('receipt_waiting', 24)).toContain('24 horas');
    });
    it('names who is told with the clinic vocabulary', () => {
        expect(alertRuleAudienceText(['vendedor'])).toBe('Recepção');
        expect(alertRuleAudienceText(['admin', 'vendedor', 'manager'])).toBe('Recepção, Gerente e Administrador');
        expect(JSON.stringify(alertRuleAudienceText(['vendedor']))).not.toMatch(/vendedor|lead/i);
    });
    it('writes minutes as a person reads them', () => {
        expect(minutesText(240)).toBe('4 horas');
        expect(minutesText(60)).toBe('1 hora');
        expect(minutesText(45)).toBe('45 minutos');
    });
    it('starts a new rule with safe defaults and round-trips an existing one', () => {
        expect(emptyAlertRuleInput()).toMatchObject({ id: null, kind: 'missed_streak', threshold: 2, audience: ['vendedor'], severity: 'warning', escalateMinutes: 240, enabled: true });
        expect(alertRuleToInput(RULE)).toEqual({ ...RULE, id: RULE.id, escalateMinutes: 240 });
        expect(emptyAlertRuleInput('cancellations')).toMatchObject({ threshold: 2, windowDays: 30 });
        expect(emptyAlertRuleInput('absent_days').windowDays).toBeNull();
    });
});

describe('rule list', () => {
    const noop = () => undefined;
    it('shows an empty state and the rules with their audience and urgency', () => {
        const empty = renderToStaticMarkup(<AlertRuleList rules={[]} busyId={null} onEdit={noop} onToggle={noop} onDelete={noop} />);
        expect(empty).toContain('Nenhuma regra ainda');
        const html = renderToStaticMarkup(<AlertRuleList rules={[RULE, { ...RULE, id: '33333333-3333-4333-8333-333333333333', enabled: false, kind: 'absent_days', threshold: 30 }]} busyId={null} onEdit={noop} onToggle={noop} onDelete={noop} />);
        expect(html).toContain('Quando o paciente faltar 2 vezes seguidas');
        expect(html).toContain('Avisa Recepção e Gerente');
        expect(html).toContain('Urgente');
        expect(html).toContain('gerência em 4 horas');
        expect(html).toContain('desligada');
        expect(html).toContain('Editar');
        expect(html).toContain('Excluir');
    });
});

describe('rule form', () => {
    const noop = () => undefined;
    const render = (value = emptyAlertRuleInput(), preview: Parameters<typeof AlertRuleForm>[0]['preview'] = { state: 'idle' }) => renderToStaticMarkup(
        <AlertRuleForm value={value} preview={preview} saving={false} onChange={noop} onPreview={noop} onSave={noop} onCancel={noop} />);
    it('offers only the closed lists, with labelled controls', () => {
        const html = render();
        for (const label of ['Paciente faltou várias vezes seguidas', 'Paciente sem vir há algum tempo', 'Comprovante esperando conferência']) expect(html).toContain(label);
        for (const role of ['Recepção', 'Gerente', 'Financeiro', 'Administrador']) expect(html).toContain(role);
        expect(html).not.toContain('Terapeuta');
        for (const id of ['rule-kind', 'rule-threshold', 'rule-severity', 'rule-escalate', 'rule-enabled']) expect(html).toContain(`for="${id}"`);
        expect(html).toContain('Quando o paciente faltar 2 vezes seguidas.');
        expect(html).toContain('Ver quantos seriam avisados hoje');
        expect(html).toContain('sem valores, mensagens ou diagnóstico');
        // no free text field: the text of the alert is never written by the clinic
        expect(html).not.toContain('<textarea');
        expect(html).not.toMatch(/type="text"/);
    });
    it('follows the trigger chosen', () => {
        const html = render({ ...emptyAlertRuleInput('receipt_waiting'), threshold: 24 });
        expect(html).toContain('Quando um comprovante Pix esperar 24 horas sem conferência.');
        expect(html).toContain('de 1 a 168');
    });
    it('offers the period only for the trigger that has one, and the new triggers by name', () => {
        const plain = render();
        expect(plain).not.toContain('rule-window');
        for (const label of ['Conversa sem resposta da equipe', 'Paciente desmarcou várias vezes']) expect(plain).toContain(label);
        const html = render({ ...emptyAlertRuleInput('cancellations'), threshold: 3, windowDays: 45 });
        expect(html).toContain('for="rule-window"');
        expect(html).toContain('Em quantos dias, de 7 a 90');
        expect(html).toContain('Quando o paciente desmarcar 3 vezes em 45 dias.');
        expect(render(emptyAlertRuleInput('conversation_unanswered'))).toContain('Quando uma conversa ficar 30 minutos sem resposta da equipe.');
    });
    it('shows the preview as a number only', () => {
        expect(previewText('conversation_unanswered', { state: 'done', count: 0 })).toBe('Hoje nenhuma conversa seria avisada.');
        expect(previewText('conversation_unanswered', { state: 'done', count: 2 })).toBe('2 conversas seriam avisadas hoje.');
        expect(previewText('missed_streak', { state: 'idle' })).toBe('');
        expect(previewText('missed_streak', { state: 'done', count: 0 })).toBe('Hoje ninguém seria avisado.');
        expect(previewText('missed_streak', { state: 'done', count: 1 })).toBe('1 paciente seria avisado hoje.');
        expect(previewText('absent_days', { state: 'done', count: 3 })).toBe('3 pacientes seriam avisados hoje.');
        expect(previewText('receipt_waiting', { state: 'done', count: 2 })).toBe('2 comprovantes seriam avisados hoje.');
        expect(previewText('missed_streak', { state: 'done', count: 80 })).toContain('até 50 alertas por vez');
        expect(previewText('missed_streak', { state: 'error', message: 'Falhou.' })).toBe('Falhou.');
        expect(render(emptyAlertRuleInput(), { state: 'done', count: 4 })).toContain('4 pacientes seriam avisados hoje.');
    });
});

describe('screen wiring', () => {
    it('shows nothing to anyone but the administrator and sits with the other alert settings', () => {
        expect(renderToStaticMarkup(<AlertRulesSettings canManage={false} />)).toBe('');
        expect(renderToStaticMarkup(<AlertRulesSettings canManage />)).toContain('Carregando as regras de alerta');
        const page = source('src/app/(dashboard)/settings/client-page.tsx');
        expect(page.match(/<AlertRulesSettings canManage=\{can\('settings:manage_organization'\)\} \/>/g)).toHaveLength(2);
    });
    it('checks the permission on the server for the list and the preview', () => {
        const actions = source('src/app/(dashboard)/settings/alert-rule-actions.ts');
        expect(actions.match(/requirePermission\('settings:manage_organization'\)/g)?.length).toBeGreaterThanOrEqual(2);
        expect(actions).toContain('previewAlertRule');
    });
});
