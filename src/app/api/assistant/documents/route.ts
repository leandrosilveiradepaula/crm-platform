import { NextResponse } from 'next/server';
import { requireAuditedAdminAction } from '@/lib/admin-audit';
import { DOCUMENT_TEXT_TYPES, documentKindFor, extractDocumentText, normalizeDocumentText } from '@/lib/document-text';
import { ServiceAgentDocumentService } from '@/services/ServiceAgentDocumentService';
import { SERVICE_AGENT_DOCUMENT_LIMITS as LIMITS, cleanServiceAgentDocumentTitle } from '@/config/service-agent';

export const runtime = 'nodejs';

const fail = (error: string, status = 400) => NextResponse.json({ error }, { status });

/** Browsers send Origin on POST; only same-origin requests may add documents. */
function sameOrigin(req: Request): boolean {
    const origin = req.headers.get('origin');
    const host = req.headers.get('x-forwarded-host') || req.headers.get('host');
    if (!origin || !host) return false;
    try { return new URL(origin).host === host; } catch { return false; }
}

/**
 * Adds a reference document for the virtual assistant: an uploaded file
 * (PDF, DOCX, TXT, MD, CSV up to 5 MB) or pasted text. Only the extracted text
 * is stored; the original file is discarded. Administrators only, audited.
 */
export async function POST(req: Request) {
    if (!sameOrigin(req)) return fail('Origem não permitida.', 403);
    let context: { userId: string; organizationId: string };
    try {
        context = await requireAuditedAdminAction('service_agent.documents.manage');
    } catch {
        return fail('Você não tem permissão para alterar o assistente virtual.', 403);
    }
    const declared = Number(req.headers.get('content-length') || 0);
    if (declared > LIMITS.fileBytes + 512 * 1024) return fail('O arquivo passa de 5 MB.', 413);

    let form: FormData;
    try { form = await req.formData(); } catch { return fail('Envio inválido.'); }

    try {
        if (await ServiceAgentDocumentService.count(context.organizationId) >= LIMITS.documents) {
            return fail(`Limite de ${LIMITS.documents} documentos. Remova algum antes de adicionar outro.`);
        }
        const file = form.get('file');
        let content: string;
        let input: { source: 'file' | 'text'; fileName: string | null; mimeType: string | null; fileSize: number | null };
        let fallbackTitle = 'Texto';
        if (file instanceof File) {
            const kind = documentKindFor(file.name);
            if (!kind) return fail('Formato não aceito. Envie PDF, Word (.docx), TXT, Markdown ou CSV.');
            if (file.size < 1 || file.size > LIMITS.fileBytes) return fail('O arquivo precisa ter até 5 MB.');
            try {
                content = await extractDocumentText(Buffer.from(await file.arrayBuffer()), kind);
            } catch {
                return fail('Não foi possível ler o arquivo. Confira se ele não está protegido por senha.');
            }
            if (!content) return fail('O arquivo não tem texto legível (pode ser uma imagem ou PDF escaneado).');
            input = { source: 'file', fileName: file.name.slice(0, 200), mimeType: DOCUMENT_TEXT_TYPES[kind], fileSize: file.size };
            fallbackTitle = file.name.replace(/\.[^.]+$/, '');
        } else {
            const text = form.get('text');
            content = typeof text === 'string' ? normalizeDocumentText(text) : '';
            if (!content) return fail('Escreva ou cole o texto.');
            input = { source: 'text', fileName: null, mimeType: null, fileSize: null };
        }
        if (content.length > LIMITS.chars) return fail('O texto passa de 200 mil caracteres. Divida em documentos menores.');
        const document = await ServiceAgentDocumentService.add(context.organizationId, context.userId, {
            ...input, content, title: cleanServiceAgentDocumentTitle(form.get('title'), fallbackTitle),
        });
        return NextResponse.json({ document });
    } catch {
        return fail('Não foi possível salvar o documento.', 500);
    }
}
