import React from 'react';
import { DEFAULT_ORGANIZATION_BRAND, type OrganizationBrand } from '@/config/brand';
import { pdfLogoSource } from './pdfBrand';
import { Page, View, Text, Image } from '@react-pdf/renderer';
import { PdfColors } from './pdfStyles';
import { LOGO_BASE64, DATACENTER_BASE64, HANDSHAKE_BASE64 } from './pdfAssetsBase64';

interface PdfConfidentialityPageProps {
    confidentialityText?: string;
    pdfColors: PdfColors;
    pdfStyles: any;
    brand?: OrganizationBrand;
}

export function PdfConfidentialityPage({ confidentialityText, pdfColors, pdfStyles, brand = DEFAULT_ORGANIZATION_BRAND }: PdfConfidentialityPageProps) {
    const text = confidentialityText || 'O conteúdo deste documento destina-se exclusivamente à avaliação interna da organização destinatária. As informações aqui contidas são proprietárias e não devem ser compartilhadas com terceiros sem autorização prévia. Qualquer alteração nas premissas técnicas ou comerciais descritas implicará na necessidade de uma revisão formal das condições propostas.';

    return (
        <Page size="A4" style={[pdfStyles.page, { paddingTop: 0, paddingBottom: 0, paddingLeft: 0, paddingRight: 0 }]}>
            {/* Gradient bar */}
            <View style={{ position: 'absolute', top: 0, left: 0, width: '50%', height: 6, backgroundColor: pdfColors.accent }} />
            <View style={{ position: 'absolute', top: 0, left: '50%', width: '50%', height: 6, backgroundColor: pdfColors.primary }} />

            <View style={{ flexDirection: 'row', flex: 1 }}>
                {/* Left Content (~60%) */}
                <View style={{ width: '60%', padding: '60px 40px', flexDirection: 'column' }}>
                    <View style={pdfStyles.logoRow}>
                        <Image src={pdfLogoSource(brand)} style={pdfStyles.logo} />
                    </View>

                    {/* Title */}
                    <View style={{ marginBottom: 40 }}>
                        <Text style={pdfStyles.sectionTitle}>
                            Termos de
                        </Text>
                        <Text style={[pdfStyles.sectionTitle, pdfStyles.sectionTitleAccent, { fontSize: 24, marginTop: -4 }]}>
                            Confidencialidade
                        </Text>
                        <View style={pdfStyles.titleUnderline} />
                    </View>

                    {/* Content Text */}
                    <Text style={{
                        fontSize: 14, color: pdfColors.text, lineHeight: 1.8,
                        marginBottom: 40, textAlign: 'justify',
                    }}>
                        {text}
                    </Text>

                    {/* Quote */}
                    <View style={{ paddingLeft: 20, borderLeftWidth: 3, borderLeftColor: pdfColors.accent }}>
                        <Text style={{
                            fontSize: 16, color: pdfColors.accent, fontStyle: 'italic', lineHeight: 1.6,
                        }}>
                            &quot;A integridade das informações e a proteção da estratégia de TI são pilares fundamentais desta parceria comercial.&quot;
                        </Text>
                    </View>
                </View>

                {/* Right Side - Image (50%) */}
                <View style={{
                    width: '50%', backgroundColor: pdfColors.primary,
                    alignItems: 'center', justifyContent: 'center', padding: 80,
                }}>
                    <Image
                        src={HANDSHAKE_BASE64}
                        style={{ width: '100%', height: 'auto' }}
                    />
                </View>
            </View>
        </Page>
    );
}
