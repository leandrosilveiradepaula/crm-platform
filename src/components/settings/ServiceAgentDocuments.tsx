'use client';

import { useRef, useState } from 'react';
import { FileText, FileUp, Loader2, Plus, ShieldAlert, Trash2, Type } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { deleteServiceAgentDocument, setServiceAgentDocumentEnabled } from '@/app/(dashboard)/settings/actions';
import { SERVICE_AGENT_DOCUMENT_EXTENSIONS, SERVICE_AGENT_DOCUMENT_LIMITS as LIMITS, type ServiceAgentDocument } from '@/config/service-agent';

const labelClass = 'text-muted-foreground text-metadata-ui font-semibold tracking-normal';
const ACCEPT = SERVICE_AGENT_DOCUMENT_EXTENSIONS.map((extension) => '.' + extension).join(',');
const formatChars = (value: number) => value.toLocaleString('pt-BR');

/** Reference documents of the virtual assistant (Settings → Assistente). */
export function ServiceAgentDocuments({ documents, onChange, disabled }: { documents: ServiceAgentDocument[]; onChange: (documents: ServiceAgentDocument[]) => void; disabled: boolean }) {
    const [mode, setMode] = useState<'file' | 'text'>('file');
    const [title, setTitle] = useState('');
    const [text, setText] = useState('');
    const [file, setFile] = useState<File | null>(null);
    const [sending, setSending] = useState(false);
    const fileRef = useRef<HTMLInputElement>(null);
    const full = documents.length >= LIMITS.documents;
    const inUse = documents.filter((document) => document.enabled);

    const reset = () => { setTitle(''); setText(''); setFile(null); if (fileRef.current) fileRef.current.value = ''; };

    const submit = async () => {
        if (sending) return;
        if (mode === 'file' && !file) { toast.error('Escolha um arquivo.'); return; }
        if (mode === 'file' && file && file.size > LIMITS.fileBytes) { toast.error('O arquivo precisa ter até 5 MB.'); return; }
        if (mode === 'text' && !text.trim()) { toast.error('Escreva ou cole o texto.'); return; }
        const body = new FormData();
        body.append('title', title);
        if (mode === 'file' && file) body.append('file', file); else body.append('text', text);
        setSending(true);
        try {
            const response = await fetch('/api/assistant/documents', { method: 'POST', body });
            const result = await response.json().catch(() => ({ error: 'Não foi possível salvar o documento.' }));
            if (!response.ok || !result.document) { toast.error(result.error || 'Não foi possível salvar o documento.'); return; }
            onChange([result.document as ServiceAgentDocument, ...documents]);
            reset();
            toast.success('Documento adicionado. O assistente passa a consultá-lo.');
        } catch {
            toast.error('Não foi possível enviar. Confira a conexão e tente de novo.');
        } finally {
            setSending(false);
        }
    };

    const toggle = async (document: ServiceAgentDocument, enabled: boolean) => {
        onChange(documents.map((item) => (item.id === document.id ? { ...item, enabled } : item)));
        const result = await setServiceAgentDocumentEnabled(document.id, enabled);
        if (!result.success) {
            onChange(documents);
            toast.error(result.error);
        }
    };

    const remove = async (document: ServiceAgentDocument) => {
        const result = await deleteServiceAgentDocument(document.id);
        if (result.success) { onChange(documents.filter((item) => item.id !== document.id)); toast.success('Documento removido.'); }
        else toast.error(result.error);
    };

    return (
        <div className="space-y-4">
            <p className="flex items-start gap-2 rounded-[var(--radius-control)] border border-warning bg-warning-subtle p-3 text-metadata-ui text-foreground">
                <ShieldAlert aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0 text-warning-readable" />
                Envie só material institucional: serviços, valores, políticas, convênios, perguntas frequentes. Nunca envie documentos com dados de pacientes ou prontuários.
            </p>

            <div className="space-y-3 rounded-[var(--radius-control)] border border-border bg-card p-3">
                <div role="radiogroup" aria-label="Como adicionar" className="flex flex-wrap gap-2">
                    <Button type="button" size="sm" role="radio" aria-checked={mode === 'file'} variant={mode === 'file' ? 'default' : 'outline'} onClick={() => setMode('file')}>
                        <FileUp className="h-4 w-4" /> Enviar arquivo
                    </Button>
                    <Button type="button" size="sm" role="radio" aria-checked={mode === 'text'} variant={mode === 'text' ? 'default' : 'outline'} onClick={() => setMode('text')}>
                        <Type className="h-4 w-4" /> Colar texto
                    </Button>
                </div>
                <div className="space-y-2">
                    <Label htmlFor="agent-document-title" className={labelClass}>Título (opcional)</Label>
                    <Input id="agent-document-title" value={title} maxLength={LIMITS.titleLength} disabled={disabled || full} placeholder={mode === 'file' ? 'Usa o nome do arquivo se ficar vazio' : 'Ex.: Política de cancelamento'} onChange={(event) => setTitle(event.target.value)} />
                </div>
                {mode === 'file' ? (
                    <div className="space-y-2">
                        <Label htmlFor="agent-document-file" className={labelClass}>Arquivo</Label>
                        <Input ref={fileRef} id="agent-document-file" type="file" accept={ACCEPT} disabled={disabled || full} onChange={(event) => setFile(event.target.files?.[0] || null)} />
                        <p className="text-metadata-ui text-muted-foreground">PDF, Word (.docx), TXT, Markdown ou CSV, até 5 MB. PDF escaneado (imagem) não tem texto para ler.</p>
                    </div>
                ) : (
                    <div className="space-y-2">
                        <Label htmlFor="agent-document-text" className={labelClass}>Texto</Label>
                        <Textarea id="agent-document-text" rows={5} value={text} maxLength={LIMITS.chars} disabled={disabled || full} placeholder="Cole aqui o conteúdo." onChange={(event) => setText(event.target.value)} />
                    </div>
                )}
                <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                    <p className="text-metadata-ui text-muted-foreground">O CRM guarda só o texto lido do arquivo. Guarde o original com a equipe.</p>
                    <Button type="button" disabled={disabled || full || sending} onClick={() => void submit()}>
                        {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
                        {sending ? 'Lendo o documento...' : 'Adicionar documento'}
                    </Button>
                </div>
                {full && <p role="status" className="text-metadata-ui text-destructive-readable">Limite de {LIMITS.documents} documentos. Remova algum para adicionar outro.</p>}
            </div>

            <div>
                <p className="text-metadata-ui font-semibold text-muted-foreground">
                    {documents.length === 0 ? 'Nenhum documento ainda.' : `${inUse.length} de ${documents.length} em uso · ${formatChars(inUse.reduce((total, document) => total + document.charCount, 0))} caracteres`}
                </p>
                {documents.length > 0 && (
                    <ul className="mt-2 space-y-2" aria-label="Documentos do assistente">
                        {documents.map((document) => (
                            <li key={document.id} data-qa-agent-document={document.id} className="flex items-start gap-3 rounded-[var(--radius-control)] border border-border bg-card p-3">
                                <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-full bg-muted text-muted-foreground">{document.source === 'file' ? <FileText className="h-4 w-4" /> : <Type className="h-4 w-4" />}</span>
                                <div className="min-w-0 flex-1">
                                    <p className="ds-type-body font-semibold text-foreground [overflow-wrap:anywhere]">{document.title}</p>
                                    <p className="text-metadata-ui text-muted-foreground [overflow-wrap:anywhere]">
                                        {[document.fileName || 'Texto colado', `${formatChars(document.charCount)} caracteres`, new Date(document.createdAt).toLocaleDateString('pt-BR')].join(' · ')}
                                    </p>
                                    {document.excerpt && <p className="mt-1 line-clamp-2 text-metadata-ui text-muted-foreground">{document.excerpt}</p>}
                                </div>
                                <div className="flex shrink-0 items-center gap-2">
                                    <Label htmlFor={`agent-document-${document.id}`} className="sr-only">Usar “{document.title}” no assistente</Label>
                                    <Switch id={`agent-document-${document.id}`} checked={document.enabled} disabled={disabled} onCheckedChange={(checked) => void toggle(document, checked)} />
                                    <Button type="button" variant="ghost" size="icon-sm" disabled={disabled} aria-label={`Remover ${document.title}`} onClick={() => void remove(document)}>
                                        <Trash2 className="h-4 w-4" />
                                    </Button>
                                </div>
                            </li>
                        ))}
                    </ul>
                )}
            </div>
        </div>
    );
}
