import { proposalDocumentPrimitives, proposalDocumentBand } from '@/design-system/proposal-document-colors';
import { DEFAULT_ORGANIZATION_BRAND, PLATFORM_ASSETS, type OrganizationBrand } from '@/config/brand';
import React from 'react';
import type { Deal, DealProduct } from '@/types/deal';
import type { Account } from '@/types/account';
import type { BillingOverride } from '@/hooks/useProposalEditorState';
import { ProposalInvestmentTable, ProposalInvestmentOptionals } from './ProposalInvestmentComponents';
import { buildProposalDisplayGroups } from './proposalDisplayValues';
import { sortProductsHierarchically } from '@/utils/productSorting';
import { useVocabulary } from '@/components/providers/VocabularyProvider';
import { usesItResellerVocabulary } from '@/config/vocabulary';

interface ProposalInvestmentPageProps {
    deal: Deal;
    distributors?: Account[];
    config?: any;
    simplifiedProductNames?: Record<string, string>;
    billingOverrides?: Record<string, BillingOverride>;
    themePrimary?: string;
    themeAccent?: string;
    brand?: OrganizationBrand;
}

export function ProposalInvestmentPage({ deal, distributors = [], config, simplifiedProductNames = {}, billingOverrides = {}, themePrimary, themeAccent, brand = DEFAULT_ORGANIZATION_BRAND, layout = 'portrait' }: ProposalInvestmentPageProps & { layout?: 'portrait' | 'landscape' }) {
    const vocabulary = useVocabulary();
    const primaryColor = themePrimary || proposalDocumentPrimitives.defaultPrimary;
    const accentColor = themeAccent || proposalDocumentPrimitives.defaultAccent;
    
    const isLandscape = layout === 'landscape';
    const width = isLandscape ? '297mm' : '210mm';
    const height = isLandscape ? '167mm' : '293mm';
    const formatCNPJ = (cnpj: string) => {
        if (!cnpj) return '-';
        const cleaned = cnpj.replace(/\D/g, '');
        if (cleaned.length !== 14) return cnpj;
        return cleaned.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5");
    };

    // Investment page shows ALL products regardless of visibility flag
    // (visibility only controls spec pages, not the financial summary)
    const products = sortProductsHierarchically(deal.deal_products || []);
    const mainProducts = products.filter(p => !p.is_optional);
    const optionalProducts = products.filter(p => p.is_optional);
    const investmentGroups = buildProposalDisplayGroups(mainProducts);

    // Grouping logic for Main Products
    interface BillingGroup {
        title: string;
        products: DealProduct[];
        type: 'reseller' | 'direct';
        distributor?: Account;
        distributorCnpj?: string;
    }
    const groups: BillingGroup[] = [];

    // 1. Reseller Group
    const resellerProducts = mainProducts.filter(p => p.billing_type === 'direct' || !p.billing_type);
    if (resellerProducts.length > 0) {
        // Find the CNPJ from any product in this group
        const resellerCnpjOverride = resellerProducts.find(p => p.distributor_cnpj && p.distributor_cnpj.length > 5)?.distributor_cnpj;
        
        groups.push({
            title: usesItResellerVocabulary(vocabulary) ? `Faturamento Revenda (${brand.displayName})` : `Faturamento próprio (${brand.displayName})`,
            products: resellerProducts,
            type: 'reseller',
            // Pass the override directly in the group metadata for easier access
            distributorCnpj: resellerCnpjOverride
        });
    }

    // 2. Direct Groups by Distributor + CNPJ (Branch Support)
    const directProducts = mainProducts.filter(p => p.billing_type === 'indirect');
    
    // Create unique keys for each unique billing entity (Distributor + Specific CNPJ)
    const directGroupKeys = Array.from(new Set(directProducts.map(p => `${p.distributor_id || 'no-dist'}|${p.distributor_cnpj || 'no-cnpj'}`)));

    directGroupKeys.forEach(key => {
        const [dId, dCnpj] = key.split('|');
        const productsInGroup = directProducts.filter(p => 
            (p.distributor_id || 'no-dist') === dId && 
            (p.distributor_cnpj || 'no-cnpj') === dCnpj
        );
        
        if (productsInGroup.length === 0) return;

        const dist = dId !== 'no-dist' ? distributors.find(d => d.id === dId) : undefined;
        
        groups.push({
            title: usesItResellerVocabulary(vocabulary) ? `Faturamento Direto (${dist?.name || vocabulary.supplier})` : `Faturamento via ${dist?.name || vocabulary.supplier.toLowerCase()}`,
            products: productsInGroup,
            type: 'direct',
            distributor: dist,
            distributorCnpj: dCnpj !== 'no-cnpj' ? dCnpj : undefined
        });
    });


    const showBilling = config?.showBillingInfo !== false;
    const hasOptionals = optionalProducts.length > 0;

    // Chunk optional products (Top-level blocks)
    // Max 3 per page (or 2 in landscape) to avoid overflow since they can have children
    const topLevelOptionals = optionalProducts.filter(p => !p.parent_id || !optionalProducts.some(op => op.id === p.parent_id));
    const optionalsPerPage = isLandscape ? 2 : 3;
    const optionalChunks: DealProduct[][] = [];
    for (let i = 0; i < topLevelOptionals.length; i += optionalsPerPage) {
        optionalChunks.push(topLevelOptionals.slice(i, i + optionalsPerPage));
    }

    const totalOptionalPages = optionalChunks.length;

    return (
        <div className="proposal-investment-multi-page">
            {/* Investment Page */}
            <div
                className="proposal-investment-page"
                data-proposal-page="true"
                style={{
                    width: width,
                    minHeight: height,
                    backgroundColor: proposalDocumentPrimitives.paperWhite,
                    display: 'flex',
                    flexDirection: 'column',
                    position: 'relative',
                    fontFamily: "'Inter', system-ui, sans-serif",
                    color: primaryColor,
                    marginBottom: '40px',
                    paddingBottom: isLandscape ? '20px' : '40px'
                }}
            >
                <div style={{ position: 'absolute', top: 0, right: 0, width: '100%', height: '6px', background: proposalDocumentBand(accentColor, primaryColor) }} />

                <div style={{ padding: isLandscape ? '25px 80px 15px 80px' : '40px 80px 20px 80px' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: isLandscape ? '15px' : '20px' }}>
                        <img src={brand.logoUrl} alt={brand.displayName} style={{ height: '42px' }} />
                    </div>
                    <h1 style={{ fontSize: '32px', fontWeight: '800', color: primaryColor, marginBottom: '8px', letterSpacing: '-1px' }}>
                        Estrutura de <span style={{ color: accentColor }}>Investimento</span>
                    </h1>
                    <div style={{ width: '40px', height: '4px', backgroundColor: accentColor, borderRadius: '2px', marginBottom: '16px' }} />
                </div>

                {investmentGroups.map(group => (
                        <ProposalInvestmentTable
                            key={group.pricingModel}
                            group={group}
                            simplifiedProductNames={simplifiedProductNames}
                            themePrimary={primaryColor}
                            themeAccent={accentColor}
                        />
                ))}

                {/* Separate billing info section */}
                {showBilling && !config?.isPriceStudy && groups.some(g => g.distributor || g.type === 'reseller') && (
                    <div style={{ padding: '0 80px', marginTop: '32px' }}>
                        <div style={{
                            fontSize: '11px',
                            fontWeight: '800',
                            color: proposalDocumentPrimitives.slate500,
                            textTransform: 'uppercase',
                            letterSpacing: '1px',
                            marginBottom: '12px',
                            display: 'flex',
                            alignItems: 'center',
                            gap: '8px'
                        }}>
                            <div style={{ width: '3px', height: '12px', backgroundColor: accentColor, borderRadius: '2px' }} />
                            Informações de Faturamento
                        </div>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                            {groups.map((group, gIdx) => (
                                <GroupBillingInfo
                                    brand={brand}
                                    key={gIdx}
                                    type={group.type}
                                    distributor={group.distributor}
                                    formatCNPJ={formatCNPJ}
                                    productNames={Array.from(
                                        group.products.reduce((acc, p) => {
                                            const rawName = (simplifiedProductNames[p.name] || p.display_name || p.name || '').toString();
                                            // Nuclear clean: remove ALL types of invisible spaces, normalize to single space, trim, and handle Case
                                            const clean = rawName.replace(/[\s\u00A0\u1680\u180e\u2000-\u200a\u202f\u205f\u3000\ufeff\u200b]+/g, ' ').trim();
                                            const key = clean.toLowerCase();
                                            
                                            if (clean && !acc.has(key)) {
                                                acc.set(key, clean);
                                            }
                                            return acc;
                                        }, new Map<string, string>()).values()
                                    )}
                                    billingOverrides={billingOverrides}
                                    themePrimary={primaryColor}
                                    themeAccent={accentColor}
                                    displayCnpjOverride={group.distributorCnpj}
                                />
                            ))}
                        </div>
                    </div>
                )}

                {config?.isPriceStudy && (
                    <div style={{ padding: '0 80px', marginTop: '10px' }}>
                        <PriceStudySection themePrimary={primaryColor} />
                    </div>
                )}

                <div style={{ marginTop: 'auto', paddingTop: '20px', display: 'flex', justifyContent: 'center', borderTop: `1px solid ${proposalDocumentPrimitives.slate100}`, color: proposalDocumentPrimitives.gray400, fontSize: '11px', paddingBottom: '20px' }}>
                    {brand.displayName} - Resumo de Investimento
                </div>
            </div>

            {/* Optionals Page(s) */}
            {optionalChunks.map((chunk, index) => (
                <div
                    key={`opt-${index}`}
                    className="proposal-investment-page"
                    data-proposal-page="true"
                    style={{
                        width: width,
                        height: height,
                        backgroundColor: proposalDocumentPrimitives.paperWhite,
                        display: 'flex',
                        flexDirection: 'column',
                        position: 'relative',
                        overflow: 'hidden',
                        fontFamily: "'Inter', system-ui, sans-serif",
                        color: primaryColor,
                        marginBottom: '40px'
                    }}
                >
                    <div style={{ position: 'absolute', top: 0, right: 0, width: '100%', height: '6px', background: proposalDocumentBand(accentColor, primaryColor) }} />
                    <div style={{ padding: isLandscape ? '25px 80px 10px 80px' : '40px 80px 10px 80px' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: isLandscape ? '15px' : '20px' }}>
                            <img src={brand.logoUrl} alt={brand.displayName} style={{ height: '42px' }} />
                        </div>
                        <h2 style={{ fontSize: '24px', fontWeight: '800', color: primaryColor, marginBottom: '8px' }}>
                            Condições de <span style={{ color: accentColor }}>Pagamento</span>
                            {totalOptionalPages > 1 && <span style={{ fontSize: '16px', color: proposalDocumentPrimitives.slate500, marginLeft: '12px', fontWeight: '400' }}>({index + 1}/{totalOptionalPages})</span>}
                        </h2>
                        <div style={{ width: '30px', height: '3px', backgroundColor: accentColor, borderRadius: '2px', marginBottom: '12px' }} />
                    </div>

                    <ProposalInvestmentOptionals
                        optionalProducts={optionalProducts}
                        rootProducts={chunk}
                        simplifiedProductNames={simplifiedProductNames}
                        themePrimary={primaryColor}
                        themeAccent={accentColor}
                    />

                    {/* Only show billing/price study on the LAST optional page */}
                    {index === totalOptionalPages - 1 && (
                        <>
                            {showBilling && !config?.isPriceStudy && (
                                <div style={{ padding: '0 80px', marginTop: '10px' }}>
                                    <GroupBillingInfo 
                                        brand={brand}
                                        type="reseller" 
                                        formatCNPJ={formatCNPJ} 
                                        themePrimary={primaryColor} 
                                        themeAccent={accentColor}
                                        productNames={Array.from(
                                            optionalProducts
                                                .filter(p => p.billing_type === 'direct' || !p.billing_type)
                                                .reduce((acc, p) => {
                                                    const rawName = (simplifiedProductNames[p.name] || p.display_name || p.name || '').toString();
                                                    const clean = rawName.replace(/[\s\u00A0\u1680\u180e\u2000-\u200a\u202f\u205f\u3000\ufeff\u200b]+/g, ' ').trim();
                                                    const key = clean.toLowerCase();
                                                    if (clean && !acc.has(key)) acc.set(key, clean);
                                                    return acc;
                                                }, new Map<string, string>()).values()
                                        )}
                                    />
                                </div>
                            )}

                            {config?.isPriceStudy && (
                                <div style={{ padding: '0 80px', marginTop: '10px' }}>
                                    <PriceStudySection themePrimary={primaryColor} />
                                </div>
                            )}
                        </>
                    )}

                    <div style={{ marginTop: 'auto', paddingTop: '20px', display: 'flex', justifyContent: 'center', borderTop: `1px solid ${proposalDocumentPrimitives.slate100}`, color: proposalDocumentPrimitives.gray400, fontSize: '11px', paddingBottom: '40px' }}>
                        {brand.displayName} - Condições Comerciais {totalOptionalPages > 1 ? `(${index + 1})` : ''}
                    </div>
                </div>
            ))}

            {/* Handle case where there are NO optionals but showBilling is true (managed in main loop actually) */}
            {!hasOptionals && showBilling && groups.length === 0 && (
                <div
                    className="proposal-investment-page"
                    data-proposal-page="true"
                    style={{
                        width: width,
                        height: height,
                        backgroundColor: proposalDocumentPrimitives.paperWhite,
                        display: 'flex',
                        flexDirection: 'column',
                        position: 'relative',
                        overflow: 'hidden',
                        fontFamily: "'Inter', system-ui, sans-serif",
                        color: primaryColor,
                        marginBottom: '40px'
                    }}
                >
                    <div style={{ position: 'absolute', top: 0, right: 0, width: '100%', height: '6px', background: proposalDocumentBand(accentColor, primaryColor) }} />
                    <div style={{ padding: isLandscape ? '30px 80px 20px 80px' : '60px 80px 20px 80px' }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: isLandscape ? '15px' : '30px' }}>
                            <img src={brand.logoUrl} alt={brand.displayName} style={{ height: '42px' }} />
                        </div>
                        <h2 style={{ fontSize: '24px', fontWeight: '800', color: primaryColor, marginBottom: '8px' }}>Condições de <span style={{ color: accentColor }}>Pagamento</span></h2>
                        <div style={{ width: '30px', height: '3px', backgroundColor: accentColor, borderRadius: '2px', marginBottom: '16px' }} />
                    </div>

                    {!config?.isPriceStudy && (
                        <div style={{ padding: '0 80px', marginTop: '10px' }}>
                            {/* If no main products and no optionals, and showBilling is true, default to reseller billing with override check */}
                            <GroupBillingInfo 
                                brand={brand}
                                type="reseller" 
                                formatCNPJ={formatCNPJ} 
                                themePrimary={primaryColor} 
                                themeAccent={accentColor}
                                displayCnpjOverride={products.find(p => p.distributor_cnpj && p.distributor_cnpj.length > 5)?.distributor_cnpj}
                                productNames={Array.from(
                                    products.reduce((acc, p) => {
                                        const rawName = (simplifiedProductNames[p.name] || p.display_name || p.name || '').toString();
                                        const clean = rawName.replace(/[\s\u00A0\u1680\u180e\u2000-\u200a\u202f\u205f\u3000\ufeff\u200b]+/g, ' ').trim();
                                        const key = clean.toLowerCase();
                                        if (clean && !acc.has(key)) acc.set(key, clean);
                                        return acc;
                                    }, new Map<string, string>()).values()
                                )}
                            />
                        </div>
                    )}

                    <div style={{ marginTop: 'auto', paddingTop: '20px', display: 'flex', justifyContent: 'center', borderTop: `1px solid ${proposalDocumentPrimitives.slate100}`, color: proposalDocumentPrimitives.gray400, fontSize: '11px', paddingBottom: '40px' }}>
                        {brand.displayName} - Condições Comerciais
                    </div>
                </div>
            )}
        </div>
    );
}

// New helper component for Group Billing Info
function GroupBillingInfo({ type, distributor, formatCNPJ, productNames = [], billingOverrides = {}, themePrimary, themeAccent, displayCnpjOverride, brand = DEFAULT_ORGANIZATION_BRAND }: { type: 'reseller' | 'direct', distributor?: Account, formatCNPJ: (v: string) => string, productNames?: string[], billingOverrides?: Record<string, BillingOverride>, themePrimary?: string, themeAccent?: string, displayCnpjOverride?: string, brand?: OrganizationBrand }) {
    const primaryColor = themePrimary || proposalDocumentPrimitives.defaultPrimary;
    const accentColor = themeAccent || proposalDocumentPrimitives.defaultAccent;

    // Ultimate deduplication logic inside the component to be 100% sure
    const deduplicatedNames = React.useMemo(() => {
        const seen = new Set<string>();
        return productNames.filter(name => {
            if (!name) return false;
            // Normalize for comparison: lowercase and single spaces
            const clean = name.toLowerCase().replace(/[\s\u00A0\u1680\u180e\u2000-\u200a\u202f\u205f\u3000\ufeff]+/g, ' ').trim();
            if (seen.has(clean)) return false;
            seen.add(clean);
            return true;
        });
    }, [productNames]);

    const productList = deduplicatedNames.length > 0 ? (
        <div style={{ marginTop: '10px', padding: '8px 12px', backgroundColor: proposalDocumentPrimitives.slate100, borderRadius: '8px' }}>
            <div style={{ fontSize: '9px', fontWeight: '700', color: proposalDocumentPrimitives.slate500, textTransform: 'uppercase', letterSpacing: '0.5px', marginBottom: '4px' }}>
                Produtos neste faturamento:
            </div>
            <div style={{ fontSize: '11px', color: primaryColor, fontWeight: '600', lineHeight: '1.6' }}>
                {deduplicatedNames.join(' • ')}
            </div>
        </div>
    ) : null;

    if (type === 'reseller') {
        return (
            <div style={{
                border: `1px solid ${proposalDocumentPrimitives.slate200}`,
                borderRadius: '12px',
                padding: '20px',
                backgroundColor: proposalDocumentPrimitives.slate50,
                position: 'relative',
                overflow: 'hidden',
                width: '100%',
                boxShadow: '0 2px 4px rgba(0,0,0,0.02)'
            }}>
                <div style={{ position: 'absolute', top: 0, left: 0, height: '100%', width: '4px', backgroundColor: proposalDocumentPrimitives.slate500 }} />
                <div style={{ fontSize: '10px', fontWeight: '800', color: proposalDocumentPrimitives.slate500, marginBottom: '8px', textTransform: 'uppercase', letterSpacing: '0.5px' }}>Faturamento Direto</div>
                <div style={{ fontSize: '14px', color: primaryColor, fontWeight: '800' }}>{brand.legalName}</div>
                <div style={{ display: 'flex', gap: '20px', marginTop: '10px', fontSize: '11px', color: proposalDocumentPrimitives.slate600 }}>
                    {(displayCnpjOverride || brand.cnpj) && <div><span style={{ fontWeight: '700', color: primaryColor }}>CNPJ:</span> {formatCNPJ(displayCnpjOverride || brand.cnpj)}</div>}
                    {brand.stateRegistration && <div><span style={{ fontWeight: '700', color: primaryColor }}>IE:</span> {brand.stateRegistration}</div>}
                </div>
                {productList}
            </div>
        );
    }

    if (distributor) {
        const override = billingOverrides[distributor.id];
        // 1. Prioritize Product-level override (from opportunity selection)
        // 2. Fallback to Proposal-level override (from editor state)
        // 3. Fallback to Distributor main CNPJ
        const displayCnpj = displayCnpjOverride || override?.selectedCnpj || distributor.cnpj;

        // Try to resolve branch name if a specific CNPJ is chosen
        const branch = (distributor as any).account_branches?.find((b: any) => b.cnpj === displayCnpjOverride);
        const displayName = branch?.name || override?.selectedBranchName || distributor.name;
        
        const displayTerms = override?.paymentTerms ?? branch?.payment_terms ?? distributor.payment_terms;
        return (
            <div style={{
                border: `1px solid ${proposalDocumentPrimitives.rose200}`,
                borderRadius: '16px',
                padding: '24px',
                backgroundColor: proposalDocumentPrimitives.paperWhite,
                position: 'relative',
                overflow: 'hidden',
                boxShadow: '0 10px 15px -3px rgba(227, 24, 55, 0.05)',
                width: '100%'
            }}>
                <div style={{ position: 'absolute', top: 0, left: 0, height: '100%', width: '6px', backgroundColor: accentColor }} />
                <div style={{ fontSize: '10px', fontWeight: '900', color: accentColor, marginBottom: '10px', textTransform: 'uppercase', letterSpacing: '1px' }}>Faturamento Direto</div>
                <div style={{ fontSize: '18px', color: primaryColor, fontWeight: '800', marginBottom: '4px' }}>{displayName}</div>
                <div style={{ fontSize: '12px', color: proposalDocumentPrimitives.slate500, marginBottom: '12px' }}>
                    <span style={{ fontWeight: '600' }}>CNPJ:</span> {formatCNPJ(displayCnpj)}
                </div>

                {productList}

                {displayTerms && (
                    <div style={{
                        padding: '20px',
                        backgroundColor: proposalDocumentPrimitives.rose50,
                        borderRadius: '12px',
                        border: `1px solid ${proposalDocumentPrimitives.rose200}`,
                        marginTop: '12px',
                    }}>
                        <span style={{
                            textTransform: 'uppercase',
                            fontSize: '10px',
                            fontWeight: '900',
                            color: accentColor,
                            display: 'block',
                            marginBottom: '12px',
                            letterSpacing: '0.5px'
                        }}>
                            Condições e Prazos de Pagamento:
                        </span>
                        <div style={{ display: 'flex', flexDirection: 'column', gap: '12px' }}>
                            {displayTerms.split(';').map((part: string, pIdx: number) => {
                                if (!part.trim()) return null;
                                return (
                                    <div key={pIdx} style={{
                                        display: 'flex',
                                        gap: '10px',
                                        fontSize: '11px',
                                        color: proposalDocumentPrimitives.rose800,
                                        lineHeight: '1.6',
                                        fontWeight: '600'
                                    }}>
                                        <div style={{ color: accentColor, fontSize: '14px', marginTop: '-2px' }}>•</div>
                                        <div style={{ flex: 1 }}>{part.trim()}</div>
                                    </div>
                                );
                            })}
                        </div>
                    </div>
                )}
            </div>
        );
    }

    return null;
}

// Helper component for Price Study Section
function PriceStudySection({ themePrimary }: { themePrimary?: string }) {
    const vocabulary = useVocabulary();
    const primaryColor = themePrimary || proposalDocumentPrimitives.defaultPrimary;
    return (
        <div style={{ marginTop: '20px' }}>
            <h3 style={{ fontSize: '14px', fontWeight: '700', color: primaryColor, marginBottom: '10px', textTransform: 'uppercase' }}>
                Estudo de Preços
            </h3>
            <div style={{
                backgroundColor: proposalDocumentPrimitives.amber50,
                border: `1px solid ${proposalDocumentPrimitives.amber100}`,
                borderRadius: '8px',
                padding: '16px',
                fontSize: '12px',
                color: proposalDocumentPrimitives.amber800,
                lineHeight: '1.5'
            }}>
                <div style={{ fontWeight: 'bold', marginBottom: '4px' }}>Validade da Estimativa</div>
                Este estudo tem validade até o dia <strong>25 de março de 2025</strong>, devido às constantes atualizações de preços por parte de {vocabulary.manufacturerPlural.toLowerCase()} e {vocabulary.supplierPlural.toLowerCase()} nesse momento do mercado.
            </div>
        </div>
    );
}
