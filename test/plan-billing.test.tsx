import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({
    role: 'finance',
    tables: {} as Record<string, Record<string, unknown>[]>,
    items: [] as Record<string, unknown>[],
    credits: [] as Record<string, unknown>[],
    calls: [] as { name: string; args: Record<string, unknown> }[],
    filters: [] as [string, string, unknown][],
    readError: '' as string,
}));

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: vi.fn() }), usePathname: () => '/financeiro/saldos' }));
vi.mock('@/hooks/usePermissions', async () => {
    const { roleAllowsPermission } = await import('@/lib/permission-matrix');
    return { usePermissions: () => ({ can: (permission: Parameters<typeof roleAllowsPermission>[1]) => roleAllowsPermission(fixture.role, permission) }) };
});
vi.mock('@/lib/server-authorization', async () => {
    const { roleAllowsPermission } = await import('@/lib/permission-matrix');
    return { requirePermission: async (permission: Parameters<typeof roleAllowsPermission>[1]) => {
        if (!roleAllowsPermission(fixture.role, permission)) throw new Error('Forbidden');
        return { organizationId: 'org', userId: 'actor' };
    } };
});
vi.mock('@/services/WhatsAppService', () => ({ WhatsAppService: {} }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: () => ({
    rpc: async (name: string, args: Record<string, unknown>) => {
        fixture.calls.push({ name, args });
        return { data: name === 'list_plan_charge_items' ? fixture.items : name === 'list_patient_credit_balances' ? fixture.credits : name === 'quote_plan_credit' ? 0 : true, error: null };
    },
    from: (table: string) => {
        const filters: ((row: Record<string, unknown>) => boolean)[] = [];
        const rows = () => (fixture.tables[table] ?? []).filter((row) => filters.every((filter) => filter(row)));
        const query = {
            select: () => query,
            eq: (column: string, value: unknown) => { fixture.filters.push([table, column, value]); filters.push((row) => row[column] === value); return query; },
            in: (column: string, values: unknown[]) => { filters.push((row) => values.includes(row[column])); return query; },
            gte: (column: string, value: string) => { filters.push((row) => String(row[column]) >= value); return query; },
            is: (column: string, value: unknown) => { filters.push((row) => (row[column] ?? null) === value); return query; },
            order: () => query,
            limit: () => query,
            maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
            then: (resolve: (value: { data: unknown; error: unknown }) => unknown) => Promise.resolve({ data: table === fixture.readError ? null : rows(), error: table === fixture.readError ? new Error('unavailable') : null }).then(resolve),
        };
        return query;
    },
}) }));

import { MonthlyBillingPreviewService } from '../src/services/MonthlyBillingPreviewService';
import { confirmMonthlyBalanceReceived, createMonthlyPixRequest, issueMonthlyPixCharge, resolveBillingReview, settleMonthlyBalanceWithCredit } from '../src/app/(dashboard)/financeiro/saldos/actions';
import { BillingSelection, selectionDueOn } from '../src/components/financeiro/BillingSelection';
import { MonthlyBalanceContent } from '../src/components/financeiro/MonthlyBalanceContent';
import { MonthlyPixChargeCard } from '../src/components/financeiro/MonthlyPixChargeCard';
import { suggestPixOfxMatches } from '../src/lib/finance/pix-ofx-match';
import type { PixReconciliationRow } from '../src/services/PixReconciliationService';

const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const patient = id(1), marked = id(11), unpriced = id(12), inCharge = id(13), charge = id(21), old = id(22);
const payload = 'X'.repeat(60);

function row(appointment: string, patch: Record<string, unknown> = {}) {
    return {
        appointment_id: appointment, starts_at: '2027-01-04T15:00:00Z', lead_id: patient, patient_name: 'Paciente Teste',
        service_id: 's', service_name: 'Sessão', professional_name: 'Profissional', provider: 'crm',
        appointment_status: 'confirmed', cancel_charged: null, change_kind: null, attendance: 'attended', payment_status: null,
        price_revision: 1, price_lead_id: patient, price_service_id: 's', amount_cents: 7000, coverage_kind: 'particular', plan_id: null, plan_name: null,
        selectable: true, advance: false, charge_on: '2027-01-04', due_on: '2027-01-06', automatic_key: 'date:2027-01-04', payment_plan_name: 'Semanal',
        ...patch,
    };
}

function storedCharge(key: string, appointment: string, patch: Record<string, unknown> = {}) {
    return {
        organization_id: 'org', id: key, patient_id: patient, status: 'open', amount_cents: 7000, due_on: '2027-01-06', pix_txid: key.slice(-12),
        pix_payload: payload, created_at: '2027-01-05T12:00:00Z', appointment_ids: [appointment], created_via: 'manual',
        replaced_at: null, replaced_reason: null, whatsapp_notification_status: 'not_queued', whatsapp_notification_detail: null,
        whatsapp_notification_sent_at: null, ...patch,
    };
}

const item = (key: string, appointment: string) => ({
    organization_id: 'org', charge_id: key, appointment_id: appointment, starts_at: '2027-01-04T15:00:00Z', service_name: 'Sessão',
    professional_name: 'Profissional', amount_cents: 7000, coverage_kind: 'particular', plan_name: null, outcome: 'attended', advance: false,
});

beforeEach(() => {
    fixture.role = 'finance'; fixture.calls = []; fixture.filters = []; fixture.readError = ''; fixture.credits = [];
    fixture.items = [row(marked), row(unpriced, { amount_cents: null, coverage_kind: null, price_revision: null, charge_on: '2027-01-05', due_on: '2027-01-07' }), row(inCharge)];
    fixture.tables = {
        app_settings: [{ organization_id: 'org', key: 'payment_policy', value: { monthlyBilling: { startsOn: '2027-01-01', pixRecipient: { key: 'fixture', name: 'TEST', city: 'TEST' } } } }],
        monthly_billing_charges: [storedCharge(charge, inCharge), storedCharge(old, marked, { status: 'replaced', replaced_reason: 'new_charge' })],
        monthly_billing_charge_items: [item(charge, inCharge), item(old, marked)],
        monthly_billing_pix_requests: [],
        monthly_billing_charge_reviews: [{ organization_id: 'org', id: id(31), patient_id: patient, charge_id: charge, appointment_id: inCharge, kind: 'old_code_excess', amount_cents: 7000, created_at: '2027-01-05T12:00:00Z', resolved_at: null }],
        appointments: [],
        leads: [{ organization_id: 'org', id: patient, contact_name: 'Paciente Teste', company: null }],
        payment_policy_activation: [{ organization_id: 'org', activated_at: '2027-01-01' }],
        payment_policies: [{ organization_id: 'org', id: 'weekly', name: 'Semanal', interval_unit: 'weeks' }],
        patient_payment_policies: [{ organization_id: 'org', lead_id: patient, policy_id: 'weekly' }],
    };
});

const preview = () => MonthlyBillingPreviewService.preview('org', Date.parse('2027-01-08T12:00:00Z'));

describe('charges of any plan', () => {
    it('reports an unavailable rebuild check without inventing a pending charge', async () => {
        fixture.readError = 'monthly_billing_charges';
        expect(await MonthlyBillingPreviewService.rebuildReplaced('org', Date.now()))
            .toEqual({ rebuilt: 0, pending: 0, unavailable: true });
    });
    it('shows an unconfirmed manual draft and recovery actions only to finance', async () => {
        const result = await preview();
        const pending = { ...result.patients[0].charges[0], whatsappNotificationStatus: 'needs_review' as const, whatsappNotificationDetail: 'manual_link_pending' };
        const finance = renderToStaticMarkup(<MonthlyPixChargeCard charge={pending} patientName="Paciente Teste" timeZone={result.timeZone} />);
        expect(finance).toContain('Ainda não há confirmação de envio');
        expect(finance).toContain('Confirmei o envio manual');
        expect(finance).toContain('Não enviei a mensagem');
        fixture.role = 'manager';
        const manager = renderToStaticMarkup(<MonthlyPixChargeCard charge={pending} patientName="Paciente Teste" timeZone={result.timeZone} />);
        expect(manager).not.toContain('Confirmei o envio manual');
        expect(manager).not.toContain('Não enviei a mensagem');
    });
    it('lists what is owed, the open charge, the replaced code and the payment to review, for one organization only', async () => {
        const result = await preview();
        const [entry] = result.patients;
        expect(entry).toMatchObject({ patientName: 'Paciente Teste', planName: 'Semanal', dayKind: 'week', status: 'ready' });
        expect(entry.items.map((value) => [value.appointmentId, value.amountCents, value.openChargeId])).toEqual([
            [marked, 7000, null], [unpriced, null, null], [inCharge, 7000, charge],
        ]);
        expect(entry.charges.map((value) => value.id)).toEqual([charge]);
        expect(entry.replacedCharges.map((value) => value.id)).toEqual([old]);
        expect(result.reviews).toMatchObject([{ kind: 'old_code_excess', amountCents: 7000, patientName: 'Paciente Teste' }]);
        for (const table of ['monthly_billing_charges', 'monthly_billing_charge_items', 'monthly_billing_pix_requests', 'monthly_billing_charge_reviews', 'leads']) {
            expect(fixture.filters).toContainEqual([table, 'organization_id', 'org']);
        }
        expect(fixture.calls.find((call) => call.name === 'list_plan_charge_items')).toMatchObject({ name: 'list_plan_charge_items', args: { p_org: 'org' } });
    });

    it('starts with everything selected, shows no total with an unpriced session and names no plan as special', async () => {
        const result = await preview();
        const html = renderToStaticMarkup(<BillingSelection patient={result.patients[0]} timeZone={result.timeZone} pixRecipientReady profiles={[]} />);
        expect(html.match(/data-state="checked"[^>]*id="billing-item-|id="billing-item-[^"]*"[^>]*data-state="checked"/g)).toHaveLength(3);
        expect(html).toContain('Todas as sessões em aberto');
        expect(html).toContain('Total selecionado: —');
        expect(html).toContain('Nenhuma cobrança sai com ela marcada');
        expect(html).toContain('Refazer cobrança · —');
        const screen = renderToStaticMarkup(<MonthlyBalanceContent preview={result} canManageWhatsApp={false} />);
        for (const text of ['Para emitir (1)', 'Aguardando pagamento (1)', 'Precisa de revisão (2)']) expect(screen).toContain(text);
        expect(screen).not.toMatch(/cobrança mensal|saldo mensal/i);
    });

    it('shows the list without any way to choose or issue to who cannot confirm', async () => {
        const result = await preview();
        fixture.role = 'manager';
        const html = renderToStaticMarkup(<BillingSelection patient={result.patients[0]} timeZone={result.timeZone} pixRecipientReady profiles={[]} />);
        expect(html).toContain('Sessão');
        expect(html).not.toContain('checkbox');
        expect(html).not.toContain('Gerar Pix');
    });

    it('offers credit settlement only when the selected amount is covered', async () => {
        fixture.items = [row(marked)];
        fixture.tables.monthly_billing_charges = [];
        fixture.credits = [{ patient_id: patient, available_cents: 9000 }];
        const result = await preview();
        const html = renderToStaticMarkup(<BillingSelection patient={result.patients[0]} timeZone={result.timeZone} pixRecipientReady profiles={[]} />);
        expect(html).toContain('Quitar com crédito');
        expect(result.patients[0].creditCents).toBe(9000);
    });

    it('deducts partial credit from Pix, hides bank request, and enables redo when credit changes on an open charge', async () => {
        fixture.items = [row(marked)];
        fixture.tables.monthly_billing_charges = [storedCharge(charge, marked)];
        fixture.tables.monthly_billing_charge_items = [item(charge, marked)];
        fixture.credits = [{ patient_id: patient, available_cents: 3000 }];
        const result = await preview();
        const profiles = [{ id: 'profile1', institution: 'Banco', nickname: 'Conta', key: 'fixture', name: 'TEST', city: 'TEST', active: true }];
        const html = renderToStaticMarkup(<BillingSelection patient={result.patients[0]} timeZone={result.timeZone} pixRecipientReady profiles={profiles} />);
        expect(html.replace(/\s/g, ' ')).toContain('Abatimento: R$ 30,00 · Restante: R$ 40,00');
        expect(html.replace(/\s/g, ' ')).toContain('type="button">Refazer cobrança · R$ 40,00</button>');
        expect(html).not.toContain('Solicitar Pix pelo banco');
    });

    it('displays deducted credit on open Pix charge card', () => {
        const html = renderToStaticMarkup(<MonthlyPixChargeCard
            charge={{
                id: charge, status: 'open', amountCents: 4000, dueOn: '2027-01-06', txid: 'TX1',
                payload: 'X'.repeat(60), qrCodeDataUrl: null, createdAt: '2027-01-05T12:00:00Z',
                createdVia: 'manual', replacedAt: null, replacedReason: null,
                whatsappNotificationStatus: 'not_queued', whatsappNotificationDetail: null, whatsappNotificationSentAt: null,
                appointmentIds: [marked],
                items: [{ appointmentId: marked, startsAt: '2027-01-05T12:00:00Z', serviceName: 'Sessão', professionalName: 'Dr.', amountCents: 7000, coverageLabel: 'Plano A' }],
                reservedCreditCents: 3000, request: null,
            }}
            patientName="Paciente Teste" timeZone="America/Sao_Paulo" />);
        expect(html.replace(/\s/g, ' ')).toContain('Crédito abatido: R$ 30,00 · Total das consultas: R$ 70,00');
    });

    it('takes the due date of the latest charge day in the selection', async () => {
        const [entry] = (await preview()).patients;
        expect(selectionDueOn(entry.items)).toBe('2027-01-07');
        expect(selectionDueOn(entry.items.filter((value) => value.appointmentId !== unpriced))).toBe('2027-01-06');
        expect(selectionDueOn([])).toBeNull();
    });
});

describe('charge actions', () => {
    const listed = [marked, inCharge];

    it('refuses every role without billing confirmation before touching the database', async () => {
        for (const role of ['manager', 'vendedor', 'therapist', 'support']) {
            fixture.role = role;
            await expect(issueMonthlyPixCharge(patient, listed, [marked], 7000, [])).rejects.toThrow('Forbidden');
            await expect(confirmMonthlyBalanceReceived(patient, listed, [marked], 7000)).rejects.toThrow('Forbidden');
            await expect(settleMonthlyBalanceWithCredit(patient, listed, [marked], 7000)).rejects.toThrow('Forbidden');
            await expect(createMonthlyPixRequest(patient, listed, [marked], 7000, 'profile-1')).rejects.toThrow('Forbidden');
            await expect(resolveBillingReview(id(31))).rejects.toThrow('Forbidden');
        }
        expect(fixture.calls).toHaveLength(0);
    });

    it('rejects a selection outside what was listed, and sends what was seen and chosen', async () => {
        for (const bad of [[[unpriced], 7000, []], [[], 7000, []], [[marked, marked], 14000, []], [[marked], 0, []], [[marked], 7000, ['x']]] as const) {
            expect((await issueMonthlyPixCharge(patient, listed, ...bad)).success).toBe(false);
        }
        expect(fixture.calls).toHaveLength(0);
        expect((await issueMonthlyPixCharge(patient, listed, [marked], 7000, [charge])).success).toBe(true);
        expect(fixture.calls.at(-1)).toMatchObject({
            name: 'create_plan_pix_with_credit',
            args: { p_org: 'org', p_patient: patient, p_listed: listed, p_ids: [marked], p_total: 7000, p_replaces: [charge], p_actor: 'actor', p_credit: 0 },
        });
        expect((await issueMonthlyPixCharge(patient, listed, [marked], 7000, [charge], 3000)).success).toBe(false);
    });

    it('blocks bank Pix requests when an overlapping open charge already reserves credit', async () => {
        fixture.tables.patient_credit_allocations = [{ organization_id: 'org', charge_id: charge, state: 'reserved', amount_cents: 3000 }];
        const result = await createMonthlyPixRequest(patient, listed, [inCharge], 7000, 'profile-1');
        expect(result).toEqual({ success: false, error: 'Este paciente tem crédito. Prepare a cobrança pelo Pix interno para aplicar o abatimento.' });
    });
});

describe('statement matching with a replaced code', () => {
    const chargeRow = (key: string, status: PixReconciliationRow['status'], txid: string): PixReconciliationRow => ({
        id: key, patientName: 'Paciente Teste', amountCents: 7000, dueOn: '2027-01-06', txid, status, createdVia: 'manual',
        createdAt: '2027-01-05T12:00:00Z', createdBy: 'Equipe', confirmedAt: null, confirmedBy: null, appointmentCount: 1,
    });
    const credit = { id: 'credit', unavailable: false, linkOnly: false, amountCents: 7000, postedOn: '2027-01-06', transactionType: 'CREDIT' };

    it('offers the replaced charge when the money carries its code, and chooses nothing between two equal amounts', () => {
        const rows = [chargeRow(old, 'replaced', 'OLDCODE'), chargeRow(charge, 'open', 'NEWCODE')];
        expect(suggestPixOfxMatches([{ ...credit, references: 'PIX OLDCODE' }], rows)[0].offer?.id).toBe(old);
        expect(suggestPixOfxMatches([{ ...credit, references: 'PIX' }], rows)[0].offer).toBeNull();
    });
});
