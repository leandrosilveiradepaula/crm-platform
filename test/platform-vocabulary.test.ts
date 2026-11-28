import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import {
    DEFAULT_VOCABULARY,
    VOCABULARY_PRESETS,
    VOCABULARY_PRESET_DEFINITIONS,
    VOCABULARY_TERM_GROUPS,
    VOCABULARY_TERM_KEYS,
    VOCABULARY_TERM_LABELS,
    VOCABULARY_TERM_MAX_LENGTH,
    RELATIONSHIP_TYPE_MANUFACTURER,
    RELATIONSHIP_TYPE_SUPPLIER,
    assetTypeLabel,
    productLineLabel,
    relationshipTypeLabel,
    resolveVocabulary,
    sanitizeVocabularySettings,
    splitAccentTitle,
    supplierPaidLabel,
} from '../src/config/vocabulary';
import { PRODUCT_CATEGORIES } from '../src/lib/constants';
import { getClassificationLabel, isHardware, isService, isSoftware, isSupport } from '../src/utils/productClassification';

describe('business vocabulary presets', () => {
    it('defaults every organization without settings to the neutral preset', () => {
        expect(DEFAULT_VOCABULARY.preset).toBe('generic');
        expect(resolveVocabulary(null)).toEqual(DEFAULT_VOCABULARY);
        expect(resolveVocabulary({ preset: 'unknown' }).preset).toBe('generic');
        expect(DEFAULT_VOCABULARY.lineHardware).toBe('Produtos');
        expect(DEFAULT_VOCABULARY.manufacturer).toBe('Marca');
        expect(DEFAULT_VOCABULARY.proposalTitle).toBe('Proposta Comercial');
    });

    it('keeps the imported IT reseller wording as an opt-in preset', () => {
        const it = resolveVocabulary({ preset: 'it_reseller' });
        expect(it).toMatchObject({
            lineHardware: 'Hardware',
            lineSoftware: 'Software',
            lineHardwareGroup: 'Hardware & Infraestrutura',
            lineSoftwareGroup: 'Software & Licenças',
            supplier: 'Distribuidor',
            manufacturer: 'Fabricante',
            productCode: 'SKU / Part Number',
            billingOwn: 'Revenda (faturamento próprio)',
            billingSupplier: 'Direto (Distribuidor)',
            proposalTitle: 'Proposta de Solução de Infraestrutura e Licenciamento',
            handoverLicenses: 'Licenças Geradas',
            handoverShipped: 'Hardware Enviado / Entregue',
        });
        expect(it.catalogCategories).toEqual(['Hardware', 'Software', 'Serviço']);
        expect(it.dealLineCategories).toEqual(['Hardware', 'Software', 'Licenciamento', 'Serviço', 'Produto']);
    });

    it('generic preset contains no IT-specific or third-party terms', () => {
        const generic = VOCABULARY_PRESET_DEFINITIONS.generic;
        const text = JSON.stringify([generic.name, generic.description, Object.values(generic.terms), generic.catalogCategories, generic.catalogSubcategories, generic.dealLineCategories]);
        expect(text).not.toMatch(/hardware|software|part number|ibm|lenovo|dell|microsoft|storage|servidor/i);
    });

    it('every preset defines every term, and the settings form lists each term exactly once', () => {
        for (const id of VOCABULARY_PRESETS) {
            const terms = VOCABULARY_PRESET_DEFINITIONS[id].terms;
            expect(Object.keys(terms).sort()).toEqual([...VOCABULARY_TERM_KEYS].sort());
            for (const key of VOCABULARY_TERM_KEYS) expect(terms[key].trim().length).toBeGreaterThan(0);
        }
        const grouped = VOCABULARY_TERM_GROUPS.flatMap((g) => g.keys);
        expect([...grouped].sort()).toEqual([...VOCABULARY_TERM_KEYS].sort());
        expect(new Set(grouped).size).toBe(grouped.length);
        for (const key of VOCABULARY_TERM_KEYS) expect(VOCABULARY_TERM_LABELS[key]).toBeTruthy();
    });
});

describe('organization overrides are sanitized', () => {
    it('applies overrides on top of the chosen preset', () => {
        const v = resolveVocabulary({ preset: 'generic', overrides: { lineHardware: 'Equipamentos', supplier: 'Atacadista' } });
        expect(v.lineHardware).toBe('Equipamentos');
        expect(v.supplier).toBe('Atacadista');
        expect(v.manufacturer).toBe(DEFAULT_VOCABULARY.manufacturer);
    });

    it('drops unknown keys, non-strings, blanks and values equal to the preset', () => {
        const stored = sanitizeVocabularySettings({
            preset: 'it_reseller',
            overrides: {
                supplier: 'Distribuidor',
                manufacturer: '   ',
                productCode: 42,
                lineService: '  Serviços   técnicos  ',
                __proto__: 'x',
                notATerm: 'x',
            },
        });
        expect(stored).toEqual({ preset: 'it_reseller', overrides: { lineService: 'Serviços técnicos' } });
    });

    it('strips control characters and caps length', () => {
        const stored = sanitizeVocabularySettings({ overrides: { supplier: 'Forn\u0000ecedor\n', asset: 'x'.repeat(500) } });
        expect(stored.overrides.supplier).toBe('Forn ecedor');
        expect(stored.overrides.asset).toHaveLength(VOCABULARY_TERM_MAX_LENGTH);
    });

    it('tolerates malformed stored values', () => {
        for (const value of [undefined, null, 'generic', 7, [], { overrides: 'x' }, { overrides: null }]) {
            expect(sanitizeVocabularySettings(value)).toEqual({ preset: 'generic', overrides: {} });
        }
    });

    it('is idempotent so the stored shape round-trips', () => {
        const once = sanitizeVocabularySettings({ preset: 'it_reseller', overrides: { supplier: 'Atacadista' } });
        expect(sanitizeVocabularySettings(once)).toEqual(once);
        expect(resolveVocabulary(once).supplier).toBe('Atacadista');
    });
});

describe('labels change, stored values and business rules do not', () => {
    it('maps stored relationship, order status and asset values to vocabulary labels', () => {
        const v = resolveVocabulary({ overrides: { supplier: 'Atacadista', manufacturer: 'Marca' } });
        expect(RELATIONSHIP_TYPE_SUPPLIER).toBe('Distribuidor');
        expect(RELATIONSHIP_TYPE_MANUFACTURER).toBe('Fabricante');
        expect(relationshipTypeLabel(v, 'Distribuidor')).toBe('Atacadista');
        expect(relationshipTypeLabel(v, 'Fabricante')).toBe('Marca');
        expect(relationshipTypeLabel(v, 'Cliente')).toBe('Cliente');
        expect(supplierPaidLabel(v)).toBe('Atacadista pagou');
        expect(assetTypeLabel(v, 'hardware')).toBe(v.assetTypeHardware);
        expect(assetTypeLabel(v, 'software_license')).toBe(v.assetTypeSoftware);
        expect(assetTypeLabel(v, 'cloud_subscription')).toBe(v.assetTypeSubscription);
        expect(productLineLabel(v, 'services')).toBe(v.lineService);
    });

    it('generic default keeps channel partners distinct from the separate "Fornecedor" relationship type', () => {
        expect(DEFAULT_VOCABULARY.supplier).not.toBe('Fornecedor');
    });

    it('suggests only category values the classifier and commission calculator already understand', () => {
        const knownDealCategories: string[] = Object.values(PRODUCT_CATEGORIES);
        for (const id of VOCABULARY_PRESETS) {
            const preset = VOCABULARY_PRESET_DEFINITIONS[id];
            for (const category of preset.dealLineCategories) expect(knownDealCategories).toContain(category);
            for (const category of preset.catalogCategories) expect([...knownDealCategories, 'Suporte']).toContain(category);
        }
        const line = (category: string) => {
            const p = { category, subcategory: '', name: '' };
            if (isSoftware(p)) return 'software';
            if (isService(p)) return 'service';
            if (isSupport(p)) return 'support';
            if (isHardware(p)) return 'hardware';
            return 'none';
        };
        expect(line('Produto')).toBe('hardware');
        expect(line('Licenciamento')).toBe('software');
        expect(line('Serviço')).toBe('service');
        expect(line('Suporte')).toBe('support');
    });

    it('words classification labels with the vocabulary without changing the classification', () => {
        const software = { category: 'Licenciamento', name: 'Plano anual' };
        const goods = { category: 'Produto', name: 'Item' };
        expect(getClassificationLabel(software)).toBe(DEFAULT_VOCABULARY.lineSoftwareGroup);
        expect(getClassificationLabel(goods)).toBe(DEFAULT_VOCABULARY.lineHardwareGroup);
        const it = resolveVocabulary({ preset: 'it_reseller' });
        expect(getClassificationLabel(software, it)).toBe('Software & Licenças');
        expect(getClassificationLabel(goods, it)).toBe('Hardware & Infraestrutura');
    });

    it('splits proposal headings into lead and accent', () => {
        expect(splitAccentTitle('Licenças e Assinaturas')).toEqual(['Licenças e', 'Assinaturas']);
        expect(splitAccentTitle('Produtos')).toEqual(['', 'Produtos']);
    });
});

describe('visible IT reseller and third-party wording is gone from shared screens', () => {
    const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', 'src'], { encoding: 'utf8' })
        .split('\n').filter((f) => /\.(tsx?)$/.test(f));
    const read = (f: string) => readFileSync(f, 'utf8');

    it('does not name the source AI assistant, distributor or vendors in the interface', () => {
        // Provider keys of pre-existing integration rows, AI prompt examples and
        // internal identifiers are data/logic, reviewed in docs/handoff/VOCABULARY.md.
        const allowed = new Set([
            'src/types/integration.ts',
            'src/app/(dashboard)/integrations/client-page.tsx',
            'src/app/(dashboard)/sales/actions.ts',
            'src/services/DistributorOrderService.ts',
            'src/components/pipeline/ProductSearch.tsx',
            'src/components/pipeline/tabs/PartnersTab.tsx',
            'src/components/proposals/ProposalHardwareProduct.tsx',
            'src/components/charts/ConversionFunnel.tsx',
            'src/hooks/useProposalIntelligence.ts',
            'src/app/api/gemini/proposal/route.ts',
        ]);
        const offenders = files.filter((f) => !allowed.has(f))
            .filter((f) => /\bwatson\b|\bibm\b|lenovo|ingram|thinkpad|poweredge|\bdell\b/i.test(read(f)));
        expect(offenders).toEqual([]);
    });

    it('routes the main IT-specific labels through the vocabulary', () => {
        const checks: Array<[string, RegExp]> = [
            ['src/components/products/ProductFormModal.tsx', /SKU \/ Part Number|>Fabricante</],
            ['src/components/pipeline/product-row/ProductFinancialDetails.tsx', /Direto \(Distribuidor\)|Revenda \(faturamento próprio\)/],
            ['src/components/sales/SalesOrderList.tsx', /Distr\. Pagou/],
            ['src/app/(dashboard)/sales/tabs/OrdersTab.tsx', /Distr\. Pagou/],
            ['src/components/goals/tabs/CommissionsTab.tsx', /label: 'Hardware'|label: 'Software'/],
            ['src/components/customers/CustomerAssetModal.tsx', /Equipamento \(Hardware\)|Licença de Software/],
            ['src/components/proposals/ProposalCoverPage.tsx', /Infraestrutura e Licenciamento/],
            ['src/components/proposals/pdf/PdfCoverPage.tsx', /Infraestrutura e Licenciamento/],
            ['src/components/handover/TechnicalHandoverModal.tsx', /Hardware Enviado/],
            ['src/components/leads/LeadFormModal.tsx', /IBM|Lenovo/],
            ['src/components/omnichannel/SmartTimeline.tsx', /Lenovo|Storage ficou/],
        ];
        for (const [file, pattern] of checks) expect({ file, match: pattern.test(read(file)) }).toEqual({ file, match: false });
    });

    it('settings persist vocabulary through an audited, organization-scoped action', () => {
        const actions = read('src/app/(dashboard)/settings/actions.ts');
        expect(actions).toMatch(/export async function saveVocabularySettings[\s\S]*requireAuditedAdminAction\('vocabulary\.save'\)/);
        const audit = read('src/lib/admin-audit.ts');
        expect(audit).toContain("'vocabulary.save': 'settings:manage_organization'");
        const service = read('src/services/SettingsService.ts');
        expect(service).toMatch(/key: 'vocabulary',\s*value,\s*organization_id: organizationId/);
    });
});
