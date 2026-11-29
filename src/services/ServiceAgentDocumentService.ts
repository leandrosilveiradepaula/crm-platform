import { createAdminClient } from '@/lib/supabase/admin';
import { SERVICE_AGENT_DOCUMENT_LIMITS, type ServiceAgentDocument } from '@/config/service-agent';

type Row = {
    id: string; title: string; source: 'file' | 'text'; file_name: string | null;
    char_count: number; enabled: boolean; created_at: string; content?: string;
};

const toDocument = (row: Row): ServiceAgentDocument => ({
    id: row.id, title: row.title, source: row.source, fileName: row.file_name,
    charCount: row.char_count, enabled: row.enabled, createdAt: row.created_at,
    excerpt: (row.content || '').slice(0, 240),
});

/**
 * Reference documents of the virtual assistant. The admin client bypasses RLS,
 * so every statement filters by the caller's organization.
 */
export class ServiceAgentDocumentService {
    static async list(organizationId: string): Promise<ServiceAgentDocument[]> {
        const supabase = createAdminClient();
        const { data, error } = await supabase
            .from('service_agent_documents')
            .select('id,title,source,file_name,char_count,enabled,created_at,content')
            .eq('organization_id', organizationId)
            .order('created_at', { ascending: false })
            .limit(SERVICE_AGENT_DOCUMENT_LIMITS.documents);
        if (error) throw new Error('Não foi possível carregar os documentos.');
        return ((data || []) as Row[]).map(toDocument);
    }

    static async count(organizationId: string): Promise<number> {
        const supabase = createAdminClient();
        const { count, error } = await supabase
            .from('service_agent_documents')
            .select('id', { count: 'exact', head: true })
            .eq('organization_id', organizationId);
        if (error) throw new Error('Não foi possível conferir os documentos.');
        return count || 0;
    }

    static async add(organizationId: string, userId: string, input: {
        title: string; source: 'file' | 'text'; fileName: string | null; mimeType: string | null; fileSize: number | null; content: string;
    }): Promise<ServiceAgentDocument> {
        const supabase = createAdminClient();
        const now = new Date().toISOString();
        const { data, error } = await supabase.from('service_agent_documents').insert([{
            organization_id: organizationId, created_by: userId,
            title: input.title, source: input.source, file_name: input.fileName, mime_type: input.mimeType,
            file_size: input.fileSize, content: input.content, char_count: input.content.length,
            enabled: true, created_at: now, updated_at: now,
        }]).select('id,title,source,file_name,char_count,enabled,created_at,content').single();
        if (error || !data) throw new Error('Não foi possível salvar o documento.');
        return toDocument(data as Row);
    }

    static async setEnabled(organizationId: string, id: string, enabled: boolean) {
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('service_agent_documents')
            .update({ enabled, updated_at: new Date().toISOString() })
            .eq('id', id).eq('organization_id', organizationId).select('id');
        if (error || !data?.length) throw new Error('Documento não encontrado.');
    }

    static async remove(organizationId: string, id: string) {
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('service_agent_documents')
            .delete().eq('id', id).eq('organization_id', organizationId).select('id');
        if (error || !data?.length) throw new Error('Documento não encontrado.');
    }

    /** Full text of the documents in use, for the assistant's instructions. */
    static async enabledContents(organizationId: string): Promise<{ title: string; content: string }[]> {
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('service_agent_documents')
            .select('title,content').eq('organization_id', organizationId).eq('enabled', true)
            .order('created_at', { ascending: true }).limit(SERVICE_AGENT_DOCUMENT_LIMITS.documents);
        if (error) throw new Error('Não foi possível carregar os documentos.');
        return (data || []) as { title: string; content: string }[];
    }
}
