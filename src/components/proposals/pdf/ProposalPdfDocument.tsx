import React from 'react';
import { DEFAULT_ORGANIZATION_BRAND, type OrganizationBrand } from '@/config/brand';
import { DEFAULT_VOCABULARY, type BusinessVocabulary } from '@/config/vocabulary';
import { Document } from '@react-pdf/renderer';
import type { SectionId, EditableTexts, EditorConfig } from '@/hooks/useProposalEditorState';
import { PdfCoverPage } from './PdfCoverPage';
import { PdfConfidentialityPage } from './PdfConfidentialityPage';
import { PdfOverviewPage } from './PdfOverviewPage';
import { PdfHardwarePage } from './PdfHardwarePage';
import { PdfSoftwarePage } from './PdfSoftwarePage';
import { PdfInvestmentPage } from './PdfInvestmentPage';
import { PdfDifferentialsPage } from './PdfDifferentialsPage';
import { PdfCustomNotesPage } from './PdfCustomNotesPage';
import { sortProductsHierarchically } from '@/utils/productSorting';
import { getPdfColors, getPdfStyles } from './pdfStyles';

interface ProposalPdfDocumentProps {
    // Deal data
    dealTitle: string;
    companyName: string;
    products: any[];
    proposalNumber?: string;

    // Editor state
    activeSections: SectionId[];
    editableTexts: EditableTexts;
    config: EditorConfig;
    aiSummary?: string;
    objectives?: any[];
    simplifiedProductNames?: Record<string, string>;

    // AI content
    softwareHighlights?: Array<{ title: string; value: string }>;
    benefitTiles?: Array<{ value: string; label: string }>;

    // Billing
    distributors?: any[];

    // Theme
    themePrimary?: string;
    themeAccent?: string;

    // Organization identity (name, legal data, logo)
    brand?: OrganizationBrand;

    // Organization business vocabulary (labels only)
    vocabulary?: BusinessVocabulary;
}

export function ProposalPdfDocument({
    dealTitle,
    companyName,
    products,
    proposalNumber,
    activeSections,
    editableTexts,
    config,
    aiSummary,
    softwareHighlights,
    benefitTiles,
    distributors,
    themePrimary,
    themeAccent,
    brand = DEFAULT_ORGANIZATION_BRAND,
    vocabulary = DEFAULT_VOCABULARY,
    objectives,
    simplifiedProductNames,
}: ProposalPdfDocumentProps) {
    const today = new Date().toLocaleDateString('pt-BR', {
        day: '2-digit', month: 'long', year: 'numeric',
    });

    const pdfColors = getPdfColors(themePrimary, themeAccent);
    const pdfStyles = getPdfStyles(pdfColors);

    const sortedProducts = sortProductsHierarchically(products);

    const sectionComponents: Record<SectionId, React.ReactNode> = {
        cover: (
            <PdfCoverPage
                brand={brand}
                vocabulary={vocabulary}
                dealTitle={dealTitle}
                companyName={companyName}
                date={today}
                proposalTitle={editableTexts.proposalTitle}
                proposalNumber={proposalNumber}
                clientLogo={config.clientLogo}
                pdfColors={pdfColors}
                pdfStyles={pdfStyles}
            />
        ),
        confidentiality: (
            <PdfConfidentialityPage
                brand={brand}
                confidentialityText={editableTexts.confidentialityText}
                pdfColors={pdfColors}
                pdfStyles={pdfStyles}
            />
        ),
        overview: (
            <PdfOverviewPage
                brand={brand}
                dealTitle={dealTitle}
                aiSummary={config.includeAISummary ? aiSummary : undefined}
                objectives={objectives}
                pdfColors={pdfColors}
                pdfStyles={pdfStyles}
            />
        ),
        hardware: (
            <PdfHardwarePage 
                brand={brand}
                vocabulary={vocabulary}
                products={sortedProducts}
                simplifiedProductNames={simplifiedProductNames}
                pdfColors={pdfColors}
                pdfStyles={pdfStyles}
            />
        ),
        software: (
            <PdfSoftwarePage
                brand={brand}
                vocabulary={vocabulary}
                products={sortedProducts}
                simplifiedProductNames={simplifiedProductNames}
                softwareHighlights={softwareHighlights}
                benefitTiles={benefitTiles}
                pdfColors={pdfColors}
                pdfStyles={pdfStyles}
            />
        ),
        investment: (
            <PdfInvestmentPage
                brand={brand}
                vocabulary={vocabulary}
                products={sortedProducts}
                simplifiedProductNames={simplifiedProductNames}
                showBillingInfo={config.showBillingInfo}
                isPriceStudy={config.isPriceStudy}
                priceStudyValidity={editableTexts.priceStudyValidity}
                distributors={distributors}
                billingOverrides={config.billingOverrides || {}}
                pdfColors={pdfColors}
                pdfStyles={pdfStyles}
            />
        ),
        differentials: (
            <PdfDifferentialsPage
                brand={brand}
                differentials={editableTexts.differentials}
                pdfColors={pdfColors}
                pdfStyles={pdfStyles}
            />
        ),
        custom_notes: (
            <PdfCustomNotesPage
                brand={brand}
                title={editableTexts.customNotesTitle}
                content={editableTexts.customNotesContent}
                pdfColors={pdfColors}
                pdfStyles={pdfStyles}
            />
        ),
    };

    return (
        <Document>
            {activeSections.map(sectionId => (
                <React.Fragment key={sectionId}>
                    {sectionComponents[sectionId]}
                </React.Fragment>
            ))}
        </Document>
    );
}
