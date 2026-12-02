/**
 * Business vocabulary: the words the CRM uses for what an organization sells
 * and with whom it works.
 *
 * The imported product spoke the language of an IT reseller (hardware,
 * software licenses, distributors, part numbers). The platform must fit any
 * B2B business, so every visible term of that kind is resolved here, per
 * organization, from a preset plus optional overrides stored in
 * `app_settings` under the key `vocabulary` (see SettingsService).
 *
 * Only labels change. Stored data values and business rules stay exactly as
 * imported: product line keys (`hardware`, `software`, `service`, `support`),
 * commission rule keys, `accounts.relationship_type` values
 * (`Distribuidor`, `Fabricante`), order status `distribuidor_pagou`, asset
 * types and the product classification used to split proposal pages.
 */

export const VOCABULARY_PRESETS = ['generic', 'it_reseller', 'psychology_clinic'] as const;
export type VocabularyPresetId = typeof VOCABULARY_PRESETS[number];

/** Internal product line keys. They are data/rule keys, never shown as-is. */
export type ProductLineKey = 'hardware' | 'software' | 'service' | 'support';

export interface BusinessVocabularyTerms {
    /** Short label of each product line (commission cards, filters). */
    lineHardware: string;
    lineSoftware: string;
    lineService: string;
    lineSupport: string;
    /** Section titles of each product line on proposals. */
    lineHardwareGroup: string;
    lineSoftwareGroup: string;
    /** One-line descriptions of each product line. */
    lineHardwareDescription: string;
    lineSoftwareDescription: string;
    lineServiceDescription: string;
    /** Partner that bills the customer on the organization's behalf. */
    supplier: string;
    supplierPlural: string;
    /** Brand / maker of a catalog item. */
    manufacturer: string;
    manufacturerPlural: string;
    /** Catalog item code. */
    productCode: string;
    productCodeShort: string;
    /** Items installed at or licensed to a customer (post-sales). */
    asset: string;
    assetPlural: string;
    assetTypeHardware: string;
    assetTypeSoftware: string;
    assetTypeSubscription: string;
    assetSerial: string;
    /** Billing modes of a deal line (`billing_type` direct / indirect). */
    billingOwn: string;
    billingSupplier: string;
    /** Default title of a new proposal. */
    proposalTitle: string;
    /** Post-sales handover checklist items. */
    handoverLicenses: string;
    handoverShipped: string;
}

export type VocabularyTermKey = keyof BusinessVocabularyTerms;

export interface BusinessVocabulary extends BusinessVocabularyTerms {
    preset: VocabularyPresetId;
    /**
     * Catalog suggestions. Categories are stored free text; every suggested
     * category is an existing value already understood by product
     * classification and the commission calculator (guarded by
     * test/platform-vocabulary.test.ts), so changing presets never changes
     * which proposal page or commission rule a product falls into.
     */
    catalogCategories: readonly string[];
    catalogSubcategories: Readonly<Record<string, readonly string[]>>;
    /** Category choices offered on a deal line. */
    dealLineCategories: readonly string[];
}

export interface VocabularyPreset {
    id: VocabularyPresetId;
    name: string;
    description: string;
    terms: Readonly<BusinessVocabularyTerms>;
    catalogCategories: readonly string[];
    catalogSubcategories: Readonly<Record<string, readonly string[]>>;
    dealLineCategories: readonly string[];
}

const GENERIC: VocabularyPreset = Object.freeze({
    id: 'generic',
    name: 'Genérico (qualquer negócio)',
    description: 'Termos neutros para empresas de produtos, serviços ou assinaturas.',
    terms: Object.freeze({
        lineHardware: 'Produtos',
        lineSoftware: 'Licenças e assinaturas',
        lineService: 'Serviços',
        lineSupport: 'Suporte e garantia',
        lineHardwareGroup: 'Produtos',
        lineSoftwareGroup: 'Licenças e Assinaturas',
        lineHardwareDescription: 'Itens físicos e mercadorias',
        lineSoftwareDescription: 'Licenças, planos e itens recorrentes',
        lineServiceDescription: 'Serviços, consultoria e suporte',
        // 'Fornecedor' is already a separate relationship type; keep the
        // channel term so both remain distinguishable in lists and filters.
        supplier: 'Distribuidor',
        supplierPlural: 'Distribuidores',
        manufacturer: 'Marca',
        manufacturerPlural: 'Marcas',
        productCode: 'Código / SKU',
        productCodeShort: 'Código',
        asset: 'Item do cliente',
        assetPlural: 'Itens do cliente',
        assetTypeHardware: 'Produto físico',
        assetTypeSoftware: 'Licença',
        assetTypeSubscription: 'Assinatura',
        assetSerial: 'Número de série ou chave',
        billingOwn: 'Faturamento próprio',
        billingSupplier: 'Faturamento pelo distribuidor',
        proposalTitle: 'Proposta Comercial',
        handoverLicenses: 'Licenças ou acessos liberados',
        handoverShipped: 'Produtos enviados / entregues',
    }),
    catalogCategories: Object.freeze(['Produto', 'Licenciamento', 'Serviço']),
    catalogSubcategories: Object.freeze({
        'Serviço': Object.freeze(['Consultoria', 'Implementação', 'Suporte', 'Gerenciamento', 'Treinamento']),
        'Suporte': Object.freeze(['Garantia', 'Manutenção', 'Consultoria', 'Assistência Técnica', 'Atualização']),
    }),
    dealLineCategories: Object.freeze(['Produto', 'Licenciamento', 'Serviço']),
});

/** The vocabulary of the imported product, kept for IT resellers. */
const IT_RESELLER: VocabularyPreset = Object.freeze({
    id: 'it_reseller',
    name: 'Revenda de TI',
    description: 'Vocabulário original: hardware, software, licenças, distribuidores e part numbers.',
    terms: Object.freeze({
        lineHardware: 'Hardware',
        lineSoftware: 'Software',
        lineService: 'Serviços',
        lineSupport: 'Suporte & Garantia',
        lineHardwareGroup: 'Hardware & Infraestrutura',
        lineSoftwareGroup: 'Software & Licenças',
        lineHardwareDescription: 'Equipamentos físicos',
        lineSoftwareDescription: 'Licenças e sistemas',
        lineServiceDescription: 'Consultoria e suporte',
        supplier: 'Distribuidor',
        supplierPlural: 'Distribuidores',
        manufacturer: 'Fabricante',
        manufacturerPlural: 'Fabricantes',
        productCode: 'SKU / Part Number',
        productCodeShort: 'SKU',
        asset: 'Equipamento/Licença',
        assetPlural: 'Equipamentos/Licenças',
        assetTypeHardware: 'Equipamento (Hardware)',
        assetTypeSoftware: 'Licença de Software',
        assetTypeSubscription: 'Assinatura Cloud',
        assetSerial: 'S/N ou License Key',
        billingOwn: 'Revenda (faturamento próprio)',
        billingSupplier: 'Direto (Distribuidor)',
        proposalTitle: 'Proposta de Solução de Infraestrutura e Licenciamento',
        handoverLicenses: 'Licenças Geradas',
        handoverShipped: 'Hardware Enviado / Entregue',
    }),
    catalogCategories: Object.freeze(['Hardware', 'Software', 'Serviço']),
    catalogSubcategories: Object.freeze({
        Hardware: Object.freeze(['Servidores', 'Storage', 'Networking', 'Dispositivos de Usuário', 'Periféricos']),
        Software: Object.freeze(['Sistema Operacional', 'Banco de Dados', 'Middleware', 'Segurança', 'Aplicações']),
        'Serviço': Object.freeze(['Consultoria', 'Implementação', 'Suporte', 'Gerenciamento', 'Treinamento']),
        'Suporte': Object.freeze(['Garantia', 'Manutenção', 'Consultoria', 'Assistência Técnica', 'Atualização']),
    }),
    dealLineCategories: Object.freeze(['Hardware', 'Software', 'Licenciamento', 'Serviço', 'Produto']),
});

/**
 * Clinics that sell psychological care. Sessions are the service line and
 * packages or monthly plans the recurring line; categories keep the values the
 * classifier already understands. Commercial wording only: no clinical record.
 */
const PSYCHOLOGY_CLINIC: VocabularyPreset = Object.freeze({
    id: 'psychology_clinic',
    name: 'Clínica de psicologia',
    description: 'Sessões, pacotes e planos de atendimento; convênio como parceiro que fatura.',
    terms: Object.freeze({
        lineHardware: 'Materiais',
        lineSoftware: 'Pacotes e planos',
        lineService: 'Sessões e atendimentos',
        lineSupport: 'Acompanhamento',
        lineHardwareGroup: 'Materiais',
        lineSoftwareGroup: 'Pacotes e Planos',
        lineHardwareDescription: 'Materiais, testes e itens físicos',
        lineSoftwareDescription: 'Pacotes de sessões e planos mensais',
        lineServiceDescription: 'Sessões avulsas, avaliações e orientações',
        supplier: 'Convênio',
        supplierPlural: 'Convênios',
        manufacturer: 'Marca',
        manufacturerPlural: 'Marcas',
        productCode: 'Código',
        productCodeShort: 'Código',
        asset: 'Plano do paciente',
        assetPlural: 'Planos do paciente',
        assetTypeHardware: 'Material',
        assetTypeSoftware: 'Pacote de sessões',
        assetTypeSubscription: 'Plano mensal',
        assetSerial: 'Identificador do plano',
        billingOwn: 'Particular (pela clínica)',
        billingSupplier: 'Pelo convênio',
        proposalTitle: 'Plano de Atendimento',
        handoverLicenses: 'Agenda e acessos liberados',
        handoverShipped: 'Materiais entregues',
    }),
    catalogCategories: Object.freeze(['Serviço', 'Licenciamento', 'Produto']),
    catalogSubcategories: Object.freeze({
        'Serviço': Object.freeze(['Psicoterapia individual', 'Terapia de casal', 'Terapia infantil', 'Avaliação psicológica', 'Orientação']),
        'Suporte': Object.freeze(['Acompanhamento', 'Retorno']),
    }),
    dealLineCategories: Object.freeze(['Serviço', 'Licenciamento', 'Produto']),
});

export const VOCABULARY_PRESET_DEFINITIONS: Readonly<Record<VocabularyPresetId, VocabularyPreset>> = Object.freeze({
    generic: GENERIC,
    it_reseller: IT_RESELLER,
    psychology_clinic: PSYCHOLOGY_CLINIC,
});

export const DEFAULT_VOCABULARY_PRESET: VocabularyPresetId = 'generic';

/** Organizations that never chose a vocabulary follow their lead funnel: a clinic funnel speaks as a clinic. */
export function defaultVocabularyPresetFor(funnelPreset: string | null | undefined): VocabularyPresetId {
    return funnelPreset === 'psychology_clinic' ? 'psychology_clinic' : DEFAULT_VOCABULARY_PRESET;
}

export const VOCABULARY_TERM_KEYS = Object.keys(GENERIC.terms) as VocabularyTermKey[];

/** Labels shown in Settings for each editable term. */
export const VOCABULARY_TERM_LABELS: Readonly<Record<VocabularyTermKey, string>> = Object.freeze({
    lineHardware: 'Linha de produtos físicos',
    lineSoftware: 'Linha de licenças e recorrentes',
    lineService: 'Linha de serviços',
    lineSupport: 'Linha de suporte e garantia',
    lineHardwareGroup: 'Título da seção de produtos físicos na proposta',
    lineSoftwareGroup: 'Título da seção de licenças na proposta',
    lineHardwareDescription: 'Descrição da linha de produtos físicos',
    lineSoftwareDescription: 'Descrição da linha de licenças',
    lineServiceDescription: 'Descrição da linha de serviços',
    supplier: 'Parceiro que fatura (singular)',
    supplierPlural: 'Parceiro que fatura (plural)',
    manufacturer: 'Marca ou fabricante (singular)',
    manufacturerPlural: 'Marca ou fabricante (plural)',
    productCode: 'Código do item',
    productCodeShort: 'Código do item (curto)',
    asset: 'Item do cliente no pós-venda (singular)',
    assetPlural: 'Item do cliente no pós-venda (plural)',
    assetTypeHardware: 'Tipo de item: físico',
    assetTypeSoftware: 'Tipo de item: licença',
    assetTypeSubscription: 'Tipo de item: assinatura',
    assetSerial: 'Identificador do item',
    billingOwn: 'Faturamento pela organização',
    billingSupplier: 'Faturamento pelo parceiro',
    proposalTitle: 'Título padrão da proposta',
    handoverLicenses: 'Passagem: licenças ou acessos',
    handoverShipped: 'Passagem: entrega',
});

/** Settings form sections; every term key appears exactly once. */
export const VOCABULARY_TERM_GROUPS: ReadonlyArray<{ title: string; keys: readonly VocabularyTermKey[] }> = [
    { title: 'Linhas de produto', keys: ['lineHardware', 'lineSoftware', 'lineService', 'lineSupport', 'lineHardwareGroup', 'lineSoftwareGroup', 'lineHardwareDescription', 'lineSoftwareDescription', 'lineServiceDescription'] },
    { title: 'Parceiros e catálogo', keys: ['supplier', 'supplierPlural', 'manufacturer', 'manufacturerPlural', 'productCode', 'productCodeShort', 'billingOwn', 'billingSupplier'] },
    { title: 'Pós-venda e propostas', keys: ['asset', 'assetPlural', 'assetTypeHardware', 'assetTypeSoftware', 'assetTypeSubscription', 'assetSerial', 'handoverLicenses', 'handoverShipped', 'proposalTitle'] },
];

export const VOCABULARY_TERM_MAX_LENGTH = 80;

/** Shape stored in `app_settings.value` for key `vocabulary`. */
export interface VocabularySettings {
    preset?: VocabularyPresetId | string | null;
    overrides?: Partial<Record<VocabularyTermKey, string | null>> | null;
}

const isPresetId = (value: unknown): value is VocabularyPresetId =>
    typeof value === 'string' && (VOCABULARY_PRESETS as readonly string[]).includes(value);

const cleanTerm = (value: unknown): string => {
    if (typeof value !== 'string') return '';
    // Collapse whitespace and drop control characters; labels are plain text.
    return value.replace(/[\u0000-\u001f\u007f]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, VOCABULARY_TERM_MAX_LENGTH);
};

/**
 * Normalize untrusted settings into the stored shape: known preset, known
 * term keys only, trimmed non-empty strings, overrides equal to the preset
 * dropped. Used both when saving and when reading.
 */
export function sanitizeVocabularySettings(input: unknown): { preset: VocabularyPresetId; overrides: Partial<Record<VocabularyTermKey, string>> } {
    const raw = (input && typeof input === 'object' ? input : {}) as VocabularySettings;
    const preset = isPresetId(raw.preset) ? raw.preset : DEFAULT_VOCABULARY_PRESET;
    const base = VOCABULARY_PRESET_DEFINITIONS[preset].terms;
    const overrides: Partial<Record<VocabularyTermKey, string>> = {};
    const source = raw.overrides && typeof raw.overrides === 'object' ? raw.overrides : {};
    for (const key of VOCABULARY_TERM_KEYS) {
        if (!Object.prototype.hasOwnProperty.call(source, key)) continue;
        const value = cleanTerm((source as Record<string, unknown>)[key]);
        if (value && value !== base[key]) overrides[key] = value;
    }
    return { preset, overrides };
}

export function resolveVocabulary(settings?: unknown): BusinessVocabulary {
    const { preset, overrides } = sanitizeVocabularySettings(settings);
    const definition = VOCABULARY_PRESET_DEFINITIONS[preset];
    return Object.freeze({
        ...definition.terms,
        ...overrides,
        preset,
        catalogCategories: definition.catalogCategories,
        catalogSubcategories: definition.catalogSubcategories,
        dealLineCategories: definition.dealLineCategories,
    });
}

export const DEFAULT_VOCABULARY: BusinessVocabulary = resolveVocabulary(null);

// ── Helpers for stored values whose labels depend on the vocabulary ────────

/** Label of a product line key as used by commission rules and proposals. */
export function productLineLabel(vocabulary: BusinessVocabulary, key: ProductLineKey | 'services'): string {
    switch (key) {
        case 'hardware': return vocabulary.lineHardware;
        case 'software': return vocabulary.lineSoftware;
        case 'service':
        case 'services': return vocabulary.lineService;
        case 'support': return vocabulary.lineSupport;
    }
}

/** Stored `accounts.relationship_type` values kept from the imported schema. */
export const RELATIONSHIP_TYPE_SUPPLIER = 'Distribuidor' as const;
export const RELATIONSHIP_TYPE_MANUFACTURER = 'Fabricante' as const;

/** Visible label for a stored `accounts.relationship_type` value. */
export function relationshipTypeLabel(vocabulary: BusinessVocabulary, value: string | null | undefined): string {
    if (value === RELATIONSHIP_TYPE_SUPPLIER) return vocabulary.supplier;
    if (value === RELATIONSHIP_TYPE_MANUFACTURER) return vocabulary.manufacturer;
    return value || '';
}

/** Label of sales order status `distribuidor_pagou`. */
export function supplierPaidLabel(vocabulary: BusinessVocabulary): string {
    return `${vocabulary.supplier} pagou`;
}

/** Visible label for a stored post-sales asset type. */
export function assetTypeLabel(vocabulary: BusinessVocabulary, type: string | null | undefined): string {
    if (type === 'hardware') return vocabulary.assetTypeHardware;
    if (type === 'software_license') return vocabulary.assetTypeSoftware;
    if (type === 'cloud_subscription') return vocabulary.assetTypeSubscription;
    return type || '';
}

/**
 * Split a section title into a lead and an accented last word, the way
 * proposal pages style their headings ("Licenças e" + "Assinaturas").
 */
export function splitAccentTitle(title: string): [string, string] {
    const clean = title.trim();
    const cut = clean.lastIndexOf(' ');
    if (cut <= 0) return ['', clean];
    return [clean.slice(0, cut), clean.slice(cut + 1)];
}

/** True when the organization uses the imported IT reseller vocabulary. */
export function usesItResellerVocabulary(vocabulary: BusinessVocabulary): boolean {
    return vocabulary.preset === 'it_reseller';
}
