import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { Document, Packer, Paragraph, TextRun } from 'docx';
import { documentKindFor, extractDocumentText, extractDocxText, normalizeDocumentText } from '../src/lib/document-text';
import { buildServiceAgentInstructions, cleanServiceAgentDocumentTitle, sanitizeServiceAgentSettings } from '../src/config/service-agent';

const read = (f: string) => readFileSync(f, 'utf8');

describe('assistant document text extraction', () => {
    it('accepts only text formats it can read', () => {
        expect(documentKindFor('Serviços.PDF')).toBe('pdf');
        expect(documentKindFor('faq.docx')).toBe('docx');
        expect(documentKindFor('notas.md')).toBe('md');
        expect(documentKindFor('foto.jpg')).toBeNull();
        expect(documentKindFor('antigo.doc')).toBeNull();
        expect(documentKindFor('sem-extensao')).toBeNull();
    });

    it('reads a real PDF and a real Word file', async () => {
        const pdf = await extractDocumentText(readFileSync('test/fixtures/service-agent/servicos.pdf'), 'pdf');
        expect(pdf).toContain('Avaliação inicial: 50 minutos');
        const docx = await extractDocumentText(readFileSync('test/fixtures/service-agent/servicos.docx'), 'docx');
        expect(docx).toContain('Convênios aceitos: Plano Exemplo');
    });

    it('reads DOCX paragraphs and decodes XML entities', async () => {
        const file = new Document({ sections: [{ children: [
            new Paragraph({ children: [new TextRun('Política & valores <2026>')] }),
            new Paragraph('Segunda linha'),
        ] }] });
        const text = normalizeDocumentText(extractDocxText(await Packer.toBuffer(file)));
        expect(text).toBe('Política & valores <2026>\nSegunda linha');
    });

    it('rejects broken files instead of storing garbage', async () => {
        await expect(extractDocumentText(Buffer.from('not a zip'), 'docx')).rejects.toThrow();
        await expect(extractDocumentText(Buffer.from('%PDF-1.4 broken'), 'pdf')).rejects.toThrow();
    });

    it('normalizes whitespace and keeps paragraphs', () => {
        expect(normalizeDocumentText('  a\t\tb \r\n\r\n\r\n\r\nc\u0000  ')).toBe('a b\n\nc');
        expect(cleanServiceAgentDocumentTitle('   ', 'arquivo')).toBe('arquivo');
        expect(cleanServiceAgentDocumentTitle('x'.repeat(300))).toHaveLength(120);
    });
});

describe('assistant documents in the instructions', () => {
    it('adds documents after the configuration, which keeps priority', () => {
        const text = buildServiceAgentInstructions(sanitizeServiceAgentSettings({ healthMode: true }), 'Org', [{ title: 'Política de cancelamento', content: 'Cancelar com 24 horas.' }]);
        expect(text).toContain('### Política de cancelamento\nCancelar com 24 horas.');
        expect(text.indexOf('Documentos de referência')).toBeLessThan(text.indexOf('Regras obrigatórias'));
        expect(text).toContain('valem a configuração e as regras');
    });
});

describe('assistant documents boundaries', () => {
    const route = read('src/app/api/assistant/documents/route.ts');
    const actions = read('src/app/(dashboard)/settings/actions.ts');
    const service = read('src/services/ServiceAgentDocumentService.ts');
    const sql = read('supabase/migrations/20261129000200_platform_service_agent_documents.sql');

    it('uploads only same-origin, audited, admin-only and bounded', () => {
        expect(route).toContain('if (!sameOrigin(req))');
        expect(route).toContain("requireAuditedAdminAction('service_agent.documents.manage')");
        expect(route.indexOf('sameOrigin(req)')).toBeLessThan(route.indexOf('req.formData()'));
        expect(route).toContain('file.size > LIMITS.fileBytes');
        expect(route).toContain('content.length > LIMITS.chars');
        expect(read('src/lib/admin-audit.ts')).toContain("'service_agent.documents.manage': 'settings:manage_organization'");
        expect(actions).toMatch(/setServiceAgentDocumentEnabled[\s\S]*?requireAuditedAdminAction\('service_agent\.documents\.manage'\)/);
        expect(actions).toMatch(/deleteServiceAgentDocument[\s\S]*?requireAuditedAdminAction\('service_agent\.documents\.manage'\)/);
    });

    it('filters every statement by organization', () => {
        const statements = service.match(/\.from\('service_agent_documents'\)/g) || [];
        const scoped = service.match(/\.eq\('organization_id', organizationId\)|organization_id: organizationId/g) || [];
        expect(statements.length).toBeGreaterThanOrEqual(5);
        expect(scoped.length).toBeGreaterThanOrEqual(statements.length);
    });

    it('keeps the table server-only and bounded', () => {
        expect(sql).toContain('ENABLE ROW LEVEL SECURITY');
        expect(sql).toContain('REVOKE ALL ON TABLE public.service_agent_documents FROM anon;');
        expect(sql).toContain('REVOKE ALL ON TABLE public.service_agent_documents FROM authenticated;');
        expect(sql).toContain('char_length(content) BETWEEN 1 AND 200000');
        expect(sql).not.toMatch(/DROP|DELETE FROM|GRANT [A-Z ]+ TO (anon|authenticated)/);
    });

    it('warns against patient data and is honest about learning', () => {
        const ui = read('src/components/settings/ServiceAgentDocuments.tsx');
        expect(ui).toContain('Nunca envie documentos com dados de pacientes ou prontuários.');
        expect(read('src/components/settings/ServiceAgentSettings.tsx')).toContain('Ele não aprende sozinho');
    });
});
