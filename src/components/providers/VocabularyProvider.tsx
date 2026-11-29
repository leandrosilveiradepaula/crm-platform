'use client';

import { createContext, useContext, type ReactNode } from 'react';
import { DEFAULT_VOCABULARY, type BusinessVocabulary } from '@/config/vocabulary';

const VocabularyContext = createContext<BusinessVocabulary>(DEFAULT_VOCABULARY);

/** Supplies the organization's business vocabulary to client components. */
export function VocabularyProvider({ vocabulary, children }: { vocabulary?: BusinessVocabulary | null; children: ReactNode }) {
    return <VocabularyContext.Provider value={vocabulary || DEFAULT_VOCABULARY}>{children}</VocabularyContext.Provider>;
}

/** Organization vocabulary; neutral defaults outside a provider. */
export function useVocabulary(): BusinessVocabulary {
    return useContext(VocabularyContext);
}
