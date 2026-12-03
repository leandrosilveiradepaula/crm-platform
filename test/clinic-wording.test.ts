import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { defaultVocabularyPresetFor } from '../src/config/vocabulary';

const read = (path: string) => readFileSync(path, 'utf8');

describe('clinic organizations speak as a clinic', () => {
    it('defaults the vocabulary to the clinic preset when the funnel is a clinic and nothing was chosen', () => {
        expect(defaultVocabularyPresetFor('psychology_clinic')).toBe('psychology_clinic');
        expect(defaultVocabularyPresetFor('b2b')).toBe('generic');
        expect(defaultVocabularyPresetFor(null)).toBe('generic');
        const service = read('src/services/SettingsService.ts');
        expect(service).toContain('defaultVocabularyPresetFor(funnel?.preset)');
    });

    it('the contact form never offers product lines or company wording to a person', () => {
        const form = read('src/components/leads/LeadFormModal.tsx');
        expect(form).toContain('const freeInterest = isPerson && services.length === 0;');
        expect(form).toContain("isPerson ? (lead ? 'Editar contato' : 'Novo contato')");
        expect(form).toContain('{showCompany && ');
    });

    it('the care header searches people and hides the sales assistant', () => {
        const header = read('src/components/layout/Header.tsx');
        expect(header).toContain('{!care && (');
        const palette = read('src/components/layout/CareCommandBar.tsx');
        expect(palette).toContain('searchPeople(term)');
        expect(palette).not.toContain('useDeals');
    });

    it('care tasks hide deal links and suggestions and show the person', () => {
        const page = read('src/app/(dashboard)/activities/client-page.tsx');
        expect(page).toContain('{!care && <AiSuggestionsPanel');
        expect(page).toContain('activity.leadName');
        const modal = read('src/app/(dashboard)/activities/components/ActivityModal.tsx');
        expect(modal).toContain('{!care && <div');
    });

    it('the people search drops characters that would change the filter', () => {
        const actions = read('src/app/(dashboard)/leads/actions.ts');
        expect(actions).toContain(".replace(/[,()%*\\\\]/g, ' ')");
    });

    it('Configurações → Geral asks a clinic for clinic data, not a corporate name or state registration', () => {
        const page = read('src/app/(dashboard)/settings/client-page.tsx');
        expect(page).toContain("care={initialWorkspace.layout === 'care'}");
        expect(page).toContain("name: 'Nome da clínica'");
        expect(page).toContain('Responsável técnico');
        expect(page).toContain('Registro no conselho');
        expect(page).toContain('Telefone ou WhatsApp da recepção');
        // The state registration only appears outside the care layout.
        expect(page.indexOf('Inscrição Estadual (IE)')).toBeGreaterThan(page.indexOf('{care ? ('));
    });
});
