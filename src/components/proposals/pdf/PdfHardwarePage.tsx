import { proposalDocumentPrimitives } from '@/design-system/proposal-document-colors';
import { DEFAULT_ORGANIZATION_BRAND, type OrganizationBrand } from '@/config/brand';
import { DEFAULT_VOCABULARY, splitAccentTitle, usesItResellerVocabulary, type BusinessVocabulary } from '@/config/vocabulary';
import { pdfLogoSource } from './pdfBrand';
import React from 'react';
import { Page, View, Text, Image } from '@react-pdf/renderer';
import { PdfColors } from './pdfStyles';
import { LOGO_BASE64 } from './pdfAssetsBase64';
import { isHardware, isService, isSupport, getClassificationLabel } from '@/utils/productClassification';
import { getSmartProductDescription } from '@/utils/formatProductDescription';

interface PdfHardwarePageProps {
    products: any[];
    simplifiedProductNames?: Record<string, string>;
    pdfColors: PdfColors;
    pdfStyles: any;
    brand?: OrganizationBrand;
    vocabulary?: BusinessVocabulary;
}

export function PdfHardwarePage({ products, simplifiedProductNames = {}, pdfColors, pdfStyles, brand = DEFAULT_ORGANIZATION_BRAND, vocabulary = DEFAULT_VOCABULARY }: PdfHardwarePageProps) {
    const itReseller = usesItResellerVocabulary(vocabulary);
    const [titleLead, titleAccent] = itReseller ? ['Infraestrutura &', 'Hardware'] : splitAccentTitle(vocabulary.lineHardwareGroup);
    const hardwareProducts = products.filter(p =>
        (isHardware(p) || isSupport(p) || isService(p)) && p.is_visible_on_proposal !== false
    );
    const deduplicated = hardwareProducts.filter((p, i, self) =>
        i === self.findIndex(t => t.name === p.name)
    );

    if (deduplicated.length === 0) return null;

    // Categorize products for the specific lists
    const hw = deduplicated.filter(p => isHardware(p));
    const support = deduplicated.filter(p => isSupport(p));
    const services = deduplicated.filter(p => isService(p));

    // Extract highlighted specs for the summary grid
    const allHighlightedSpecs: Array<{ label: string; value: string }> = [];
    deduplicated.forEach(p => {
        const sourceDetails = p.description || p.tech_details;
        if (sourceDetails) {
            try {
                const parsed = typeof sourceDetails === 'string' ? JSON.parse(sourceDetails) : sourceDetails;
                if (Array.isArray(parsed)) {
                    // Collect ALL highlighted items regardless of is_visible_on_proposal
                    // because if they are marked as highlighted, they SHOULD be in the GRID
                    parsed.forEach(item => {
                        if (item.is_highlighted_on_grid && item.grid_label) {
                            // Avoid duplicates
                            if (!allHighlightedSpecs.some(s => s.label === item.grid_label)) {
                                allHighlightedSpecs.push({
                                    label: item.grid_label || 'Info',
                                    value: item.description
                                });
                            }
                        }
                    });
                }
            } catch (e) { /* ignore */ }
        }
    });

    const renderProductList = (items: any[], title: string, color: string, showSpecGrid = false) => {
        if (items.length === 0) return null;

        const showSkuColumn = items.some(p => p.show_sku_on_proposal !== false && !!p.sku);

        return (
            <View wrap={false} style={{ marginBottom: 20 }}>
                <View style={{
                    flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10,
                }}>
                    <View style={{ width: 4, height: 14, backgroundColor: color, borderRadius: 2 }} />
                    <Text style={{
                        fontSize: 14, fontWeight: 'bold', color: pdfColors.primary,
                        textTransform: 'uppercase',
                    }}>
                        {title}
                    </Text>
                </View>

                {/* Technical Summary Grid (The "GRID") specifically for Hardware */}
                {showSpecGrid && allHighlightedSpecs.length > 0 && (
                    <View wrap={false} style={{
                        flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12,
                        backgroundColor: proposalDocumentPrimitives.slate100, padding: 10, borderRadius: 10,
                        borderWidth: 1, borderColor: proposalDocumentPrimitives.slate300
                    }}>
                        {allHighlightedSpecs.map((spec, i) => (
                            <View key={i} style={{
                                width: '31%', backgroundColor: pdfColors.white, padding: 8,
                                borderRadius: 6, borderWidth: 1, borderColor: proposalDocumentPrimitives.slate300,
                                alignItems: 'center', justifyContent: 'center'
                            }}>
                                <Text style={{ fontSize: 7.5, color: pdfColors.textLight, textTransform: 'uppercase', fontWeight: 'bold', marginBottom: 2 }}>
                                    {spec.label}
                                </Text>
                                <Text style={{ fontSize: 11, color: pdfColors.primary, fontWeight: 'black', textAlign: 'center' }}>
                                    {spec.value}
                                </Text>
                            </View>
                        ))}
                    </View>
                )}

                {/* Table Header */}
                <View style={{
                    flexDirection: 'row', paddingVertical: 6, paddingHorizontal: 16,
                    borderBottomWidth: 1, borderBottomColor: pdfColors.border,
                }}>
                    <View style={{ flex: 1, paddingRight: 10 }}>
                        <Text style={{ fontSize: 9, fontWeight: 'bold', color: pdfColors.primary, textTransform: 'uppercase' }}>Descrição</Text>
                    </View>
                    {showSkuColumn && (
                        <View style={{ width: 80 }}>
                            <Text style={{ fontSize: 9, fontWeight: 'bold', color: pdfColors.primary, textTransform: 'uppercase' }}>{vocabulary.productCodeShort}</Text>
                        </View>
                    )}
                    <View style={{ width: 40, alignItems: 'center' }}>
                        <Text style={{ fontSize: 9, fontWeight: 'bold', color: pdfColors.primary, textTransform: 'uppercase' }}>Qtd</Text>
                    </View>
                </View>

                {items.map((product, idx) => (
                    <View key={idx} wrap={false} style={{
                        flexDirection: 'row', alignItems: 'flex-start', paddingVertical: 8,
                        paddingHorizontal: 16, borderBottomWidth: 1, borderBottomColor: pdfColors.border,
                        backgroundColor: idx % 2 === 0 ? pdfColors.white : pdfColors.bgLight,
                    }}>
                        {/* Name and Specs */}
                        <View style={{ flex: 1, paddingRight: 10 }}>
                            <Text style={{ fontSize: 11, fontWeight: 'semibold', color: pdfColors.text, marginBottom: 2 }}>
                                {simplifiedProductNames[product.name] || product.display_name || product.name}
                            </Text>
                            {product.duration && product.duration_unit && (
                                <Text style={{ fontSize: 9, color: pdfColors.green, fontStyle: 'italic', fontWeight: 'bold', marginBottom: 2 }}>
                                    (Válido por {product.duration} {product.duration_unit})
                                </Text>
                            )}

                            {/* Render Product Specs */}
                            {(() => {
                                let rawSpecs: any[] = [];
                                const sourceDetails = product.description || product.tech_details;
                                if (sourceDetails) {
                                    try {
                                        const parsed = typeof sourceDetails === 'string' ? JSON.parse(sourceDetails) : sourceDetails;
                                        if (Array.isArray(parsed) && parsed.length > 0) rawSpecs = parsed;
                                    } catch {
                                        // Not valid JSON or array, fallback by lines
                                        rawSpecs = (String(sourceDetails)).split('\n').filter(l => l.trim().length > 0).map((l, i) => ({ description: l, quantity: 1, is_visible_on_proposal: true, id: i }));
                                    }
                                }

                                if (rawSpecs.length > 0) {
                                    const specsLines = getSmartProductDescription(rawSpecs, 1);

                                    if (specsLines.length > 0) {
                                         return (
                                            <View style={{ marginTop: 4, paddingLeft: 4, display: 'flex', flexDirection: 'column', gap: 2 }}>
                                                {specsLines.map((spec, sIdx) => (
                                                    <View key={sIdx} style={{ flexDirection: 'row', alignItems: 'flex-start', flexWrap: 'wrap' }}>
                                                        <Text style={{ fontSize: 10, color: pdfColors.primary, marginRight: 3, marginTop: -0.5 }}>{spec.qty}x</Text>
                                                        <Text style={{ fontSize: 9.5, color: pdfColors.textLight, flex: 1, lineHeight: 1.2 }}>
                                                            {spec.description}
                                                        </Text>
                                                    </View>
                                                ))}
                                            </View>
                                        );
                                    }
                                }
                                return null;
                            })()}
                        </View>
                        {/* SKU */}
                        {showSkuColumn && (
                            <View style={{ width: 80 }}>
                                <Text style={{ fontSize: 10, color: pdfColors.textLight }}>
                                    {product.show_sku_on_proposal !== false ? (product.sku || '-') : ''}
                                </Text>
                            </View>
                        )}
                        {/* Qty */}
                        <View style={{ width: 40, alignItems: 'center' }}>
                            <Text style={{ fontSize: 11, fontWeight: 'bold', color: pdfColors.text }}>
                                {product.quantity || 1}
                            </Text>
                        </View>
                    </View>
                ))}
            </View>
        );
    };

    return (
        <Page size="A4" style={pdfStyles.page} wrap>
            {/* Top gradient bar */}
            <View style={{ position: 'absolute', top: 0, left: 0, width: '50%', height: 6, backgroundColor: pdfColors.accent }} />
            <View style={{ position: 'absolute', top: 0, left: '50%', width: '50%', height: 6, backgroundColor: pdfColors.primary }} />
            {/* Main Content */}
            <View>
                {/* Header */}
                <View style={{ marginBottom: 30 }}>
                    <View style={pdfStyles.logoRow}>
                        <Image src={pdfLogoSource(brand)} style={pdfStyles.logo} />
                    </View>
                    <View style={{ flexDirection: 'row', alignItems: 'flex-end', gap: 6 }}>
                        {titleLead ? (
                            <Text style={pdfStyles.sectionTitle}>
                                {titleLead}
                            </Text>
                        ) : null}
                        <Text style={[pdfStyles.sectionTitle, pdfStyles.sectionTitleAccent, { flexWrap: 'nowrap' }]}>
                            {titleAccent}
                        </Text>
                    </View>
                    <View style={pdfStyles.titleUnderline} />
                </View>


                {/* Product Lists */}
                {renderProductList(hw, vocabulary.lineHardwareGroup, pdfColors.primary, true)}
                {renderProductList(support, vocabulary.lineSupport, pdfColors.accent)}
                {renderProductList(services, 'Serviços Profissionais', pdfColors.emerald)}

            </View>

            {/* Fixed Footer */}
            <View fixed style={{
                position: 'absolute', bottom: 20, left: 60, right: 60,
                paddingTop: 8,
                borderTopWidth: 1,
                borderTopColor: proposalDocumentPrimitives.slate100,
                alignItems: 'center',
            }}>
                <Text style={pdfStyles.footerText}>{brand.displayName} - Confidencial</Text>
            </View>
        </Page>
    );
}
