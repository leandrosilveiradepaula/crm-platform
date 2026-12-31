import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';

const dir = 'supabase/migrations';
const files = readdirSync(dir).filter((f) => f.endsWith('.sql')).sort();
// Historical migrations adapted in the destination: source hash (certified
// bytes, as in the manifest) and the adapted hash committed here.
const ADAPTED_HISTORICAL: Record<string, { source: string; adapted: string }> = {
    '20260310144500_secure_invoice_storage.sql': {
        source: 'd6030c52ba6b1eea374be8a4726751f010af92db2c7863771f8a55c5f3c1a520',
        adapted: 'b1a2cb45a8503430bd9409ad09c61233af973e3288e3e110336486b3009c696c',
    },
};
// Applied after every historical migration, from the origin schema comparison
// (docs/handoff/SCHEMA_COMPARISON.md).
const originAlignment = [
    '20261029000000_platform_align_with_origin_schema.sql',
    '20261029000100_platform_restore_origin_routines.sql',
];
// Product changes made in the destination, after the origin alignment.
const initialProductMigrations = [
    '20261129000000_platform_lead_journey.sql',
    '20261129000100_platform_service_inbox.sql',
    '20261129000200_platform_service_agent_documents.sql',
    '20261129000300_platform_service_agent_llm.sql',
    '20261130000000_platform_lead_events.sql',
    '20261201000000_platform_channel_connections.sql',
    '20261202000000_platform_appointments.sql',
    '20261203000000_platform_appointment_reminders.sql',
    '20261204000000_platform_team_chat.sql',
    '20261205000000_platform_appointment_attendance.sql',
    '20261206000000_platform_waitlist.sql',
    '20261207000000_platform_appointment_cancel_reason.sql',
    '20261208000000_platform_lead_temperature_tags.sql',
    '20261209000000_platform_team_chat_channels.sql',
    '20261210000000_platform_service_agent_llm_openai.sql',
    '20261211000000_platform_conversation_flow_state.sql',
    '20261212000000_platform_payment_policy.sql',
    '20261213000000_platform_session_notes.sql',
    '20261214000000_platform_security_hardening.sql',
    '20261215000000_platform_agenda_source.sql',
    '20261216000000_platform_team_roles.sql',
    '20261217000000_platform_attendance_insights.sql',
    '20261218000000_platform_patient_surveys.sql',
    '20261219000000_platform_clinica_total_connection.sql',
    '20261220000000_platform_professional_profiles.sql',
    '20261221000000_platform_rls_initplan.sql',
    '20261222000000_platform_whatsapp_evolution.sql',
    '20261223000000_platform_patient_monthly_due_day.sql',
    '20261224000000_platform_appointment_price_snapshots.sql',
    '20261225000000_platform_billing_review.sql',
    '20261226000000_platform_monthly_balance_preview.sql',
    '20261227000000_platform_monthly_pix_charges.sql',
    '20261228000000_platform_automatic_monthly_pix.sql',
    '20261229000000_platform_monthly_pix_due_guard.sql',
    '20261230000000_platform_monthly_pix_receipts.sql',
    '20261231000000_platform_monthly_pix_whatsapp_delivery.sql',
    '20270101000000_platform_monthly_pix_requests.sql',
    '20270102000000_platform_pix_ofx_reconciliation.sql',
    '20270105000000_platform_agenda_blocks.sql',
    '20270106000000_platform_online_switch_reason.sql',
    '20270107000000_platform_agenda_alerts.sql',
];

const platformProduct = [...initialProductMigrations, '20270108000000_platform_charge_rule.sql', '20270109000000_platform_payment_policies.sql', '20270110000000_platform_payment_plans.sql', '20270111000000_platform_plan_charges.sql', '20270112000000_platform_paid_mark_charges.sql', '20270113000000_platform_billing_followups.sql', '20270114000000_platform_manual_pix_delivery.sql', '20270115000000_platform_patient_credits.sql', '20270116000000_platform_refund_settlement.sql', '20270117000000_platform_partial_pix_payments.sql', '20270118000000_platform_payment_ledger.sql', '20270119000000_platform_patient_erasure.sql', '20270120000000_platform_financial_guardian.sql', '20270121000000_platform_refund_installments.sql', '20270122000000_platform_financial_guardian_erasure.sql', '20270123000000_platform_foreign_key_indexes.sql', '20270124000000_platform_health_plan_rules.sql', '20270125000000_platform_plan_settlements.sql', '20270126000000_platform_plan_password_plain.sql', '20270127000000_platform_professional_payouts.sql', '20270128000000_platform_payout_dates.sql', '20270129000000_platform_appointment_place.sql', '20270130000000_platform_rooms.sql',
    '20270131000000_platform_payout_glosa.sql', '20270201000000_platform_alerts.sql',
    '20270202000000_platform_alert_push.sql',
    '20270203000000_platform_alert_rules.sql',
    '20270204000000_platform_alert_rule_triggers.sql',
    '20270205000000_platform_receipt_conference.sql', '20270206000000_platform_health_plan_batches.sql', '20270207000000_platform_payment_reminders.sql', '20270208000000_platform_clinic_finance_management.sql', '20270209000000_platform_whatsapp_identity_consent.sql', '20270210000000_platform_waitlist_offers.sql', '20270211000000_platform_revoke_authenticated_table_access.sql', '20270212000000_platform_organizations_and_login_guard.sql', '20270213000000_platform_plans_usage_and_export.sql', '20270214000000_platform_operations_and_mfa.sql', '20270215000000_platform_same_organization_references.sql', '20270216000000_platform_payout_statement.sql', '20270217000000_platform_referral_validity.sql', '20270218000000_platform_patient_packages.sql'];
const reconstruction = [
    '20260303235900_platform_untracked_baseline_tables.sql',
    '20261026204000_platform_untracked_email_templates.sql',
    '20261026204100_platform_schema_reconciliation.sql',
    '20261026204200_platform_untracked_module_tables.sql',
];

describe('platform database baseline', () => {
    it('has unique, deterministic migration versions', () => {
        const versions = files.map((f) => f.split('_')[0]);
        expect(new Set(versions).size).toBe(versions.length);
        expect(files).toContain('20240129000060_add_show_sku_on_proposal.sql');
        expect(files).toContain('20240129000061_fix_deal_products_schema.sql');
        expect(files).not.toContain('20240129000060_fix_deal_products_schema.sql');
    });

    it('adapts the invoice storage migration only by guarding the storage.objects ALTER', () => {
        const sql = readFileSync(`${dir}/20260310144500_secure_invoice_storage.sql`, 'utf8');
        expect(sql).not.toMatch(/^ALTER TABLE storage\.objects/m);
        expect(sql).toContain("EXECUTE 'ALTER TABLE storage.objects ENABLE ROW LEVEL SECURITY'");
        expect(sql.match(/CREATE POLICY/g)).toHaveLength(3);
        expect(sql).toContain("VALUES ('invoices', 'invoices', false)");
    });

    it('keeps the 75 historical migrations byte-identical to the certified source', () => {
        const manifest = readFileSync('supabase/HISTORICAL_MIGRATIONS.sha256', 'utf8')
            .split('\n').filter((l) => l && !l.startsWith('#'))
            .map((l) => l.split(/\s+/));
        expect(manifest).toHaveLength(75);
        for (const [hash, name] of manifest) {
            const actual = createHash('sha256').update(readFileSync(`${dir}/${name}`)).digest('hex');
            expect(actual, name).toBe(ADAPTED_HISTORICAL[name]?.adapted ?? hash);
            if (ADAPTED_HISTORICAL[name]) expect(hash, name).toBe(ADAPTED_HISTORICAL[name].source);
        }
        expect(files).toHaveLength(75 + reconstruction.length + 1 + originAlignment.length + platformProduct.length); // + legacy seed cleanup
    });

    it('orders reconstruction migrations before the authoritative tenant RLS', () => {
        const rls = files.indexOf('20261026204500_crm_authoritative_tenant_rls.sql');
        for (const f of reconstruction) {
            expect(files).toContain(f);
            expect(files.indexOf(f)).toBeLessThan(rls);
            const sql = readFileSync(`${dir}/${f}`, 'utf8');
            expect(sql).not.toMatch(/\bGRANT\s+[^;]*\bTO\s+anon\b/i);
            expect(sql).not.toMatch(/\bDISABLE ROW LEVEL SECURITY\b/i);
            expect(sql).not.toMatch(/\bCREATE POLICY\b/i);
        }
    });

    it('ships a local-only Supabase config and a fail-closed bootstrap verifier', () => {
        const config = readFileSync('supabase/config.toml', 'utf8');
        expect(config).toContain('project_id = "crm-platform"');
        expect(config).not.toMatch(/supabase\.co|project_ref/i);
        const verify = readFileSync('scripts/verify_platform_bootstrap.sql', 'utf8');
        for (const gate of ['PLATFORM_BOOTSTRAP_MISSING_TABLES', 'PLATFORM_BOOTSTRAP_RLS_DISABLED',
            'PLATFORM_BOOTSTRAP_ANON_TABLE_GRANTS', 'PLATFORM_BOOTSTRAP_DEFINER_WITHOUT_SEARCH_PATH',
            'PLATFORM_BOOTSTRAP_ANON_DEFINER_EXECUTE', 'PLATFORM_BOOTSTRAP_NOT_EMPTY']) expect(verify).toContain(gate);
    });

    it('removes the source legacy-tenant seed rows only on a database where that tenant is unused', () => {
        const name = '20261028000000_platform_remove_legacy_seed_rows.sql';
        // Runs after every historical/reconstruction migration; only the origin
        // alignment and product migrations (without legacy seed rows) may follow it.
        expect(files.slice(files.indexOf(name) + 1)).toEqual([...originAlignment, ...platformProduct]);
        const sql = readFileSync(`${dir}/${name}`, 'utf8');
        expect(sql).toContain('FROM public.profiles WHERE organization_id = legacy');
        expect(sql).not.toMatch(/\b(INSERT|UPDATE|ALTER|GRANT|CREATE POLICY|DROP)\b/);
        expect(sql.match(/DELETE FROM/g)).toHaveLength(2);
    });
});
