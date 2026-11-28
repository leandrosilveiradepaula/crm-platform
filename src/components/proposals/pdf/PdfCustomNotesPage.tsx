import React from 'react';
import { DEFAULT_ORGANIZATION_BRAND, type OrganizationBrand } from '@/config/brand';
import { pdfLogoSource } from './pdfBrand';
import { proposalDocumentPrimitives } from '@/design-system/proposal-document-colors';
import { Page, View, Text } from '@react-pdf/renderer';

interface PdfCustomNotesPageProps {
    title: string;
    content: string;
    pdfColors: any;
    pdfStyles: any;
    brand?: OrganizationBrand;
}

export function PdfCustomNotesPage({ title, content, pdfColors, pdfStyles, brand = DEFAULT_ORGANIZATION_BRAND }: PdfCustomNotesPageProps) {
    if (!content?.trim()) {
        return null;
    }

    // Split content by newlines to render proper paragraphs
    const paragraphs = content.split('\n');

    return (
        <Page size="A4" style={[pdfStyles.page, { padding: '40 50' }]}>
            {/* Header */}
            <View style={{ marginBottom: 30 }}>
                <Text style={{ fontSize: 24, fontWeight: 'bold', color: pdfColors.primary, marginBottom: 8 }}>
                    {title || 'Notas Adicionais'}
                </Text>
                <View style={{ width: 30, height: 3, backgroundColor: pdfColors.accent, borderRadius: 1.5 }} />
            </View>

            {/* Content properly formatted */}
            <View style={{ flex: 1 }}>
                {paragraphs.map((para, index) => (
                    // We render empty strings as spacing
                    <Text 
                        key={index} 
                        style={{ 
                            fontSize: 10, 
                            lineHeight: 1.6, 
                            color: proposalDocumentPrimitives.slate700,
                            marginBottom: para.trim() ? 8 : 4,
                            textAlign: 'justify' 
                        }}
                    >
                        {para}
                    </Text>
                ))}
            </View>
        </Page>
    );
}
