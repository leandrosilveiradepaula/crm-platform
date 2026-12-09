import { useMemo, useState } from 'react';
import { Database, FileText, Lock, Search, Shield, UserCircle } from 'lucide-react';
import { useAuditLogs } from '../../hooks/useAuditLogs';
import { Input } from '@/components/ui/input';
import { AUDIT_CATEGORY_LABELS, auditIp, describeAuditAction, describeAuditDetails } from '@/config/audit-labels';

const CATEGORY_ICON = { auth: Lock, system: Database, security: Shield } as const;

/**
 * Configurações → Auditoria: who changed what and when, in plain words.
 * The stored codes are translated for display (see config/audit-labels).
 */
export const AuditLogTab = () => {
    const { logs, loading, error } = useAuditLogs();
    const [searchTerm, setSearchTerm] = useState('');

    const rows = useMemo(() => logs.map((log) => ({
        ...log,
        title: describeAuditAction(log.action),
        note: describeAuditDetails(log.details),
        ip: auditIp(log.ip),
    })), [logs]);
    const term = searchTerm.trim().toLowerCase();
    const filtered = term ? rows.filter((row) => row.user.toLowerCase().includes(term) || row.title.toLowerCase().includes(term)) : rows;

    if (loading) return (
        <div className="flex items-center justify-center p-8" role="status" aria-label="Carregando">
            <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary"></div>
        </div>
    );
    if (error) return <div className="p-8 text-center text-destructive-readable">Não foi possível carregar o registro agora.</div>;

    return (
        <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-3">
                <div className="relative min-w-0 flex-1 basis-64">
                    <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" aria-hidden="true" />
                    <Input type="search" aria-label="Buscar por pessoa ou ação" placeholder="Buscar por pessoa ou ação" className="pl-9"
                        value={searchTerm} onChange={(e) => setSearchTerm(e.target.value)} />
                </div>
                <span className="ds-type-label text-muted-foreground">{filtered.length === 1 ? '1 registro' : `${filtered.length} registros`}</span>
            </div>

            <div className="overflow-hidden rounded-[var(--radius-panel)] border border-border">
                <div className="border-b border-border bg-muted/30 px-4 py-3">
                    <h3 className="ds-type-section-title text-foreground">Quem mudou o quê</h3>
                    <p className="ds-type-label text-muted-foreground">Mudanças de configuração e de acesso, das mais novas para as mais antigas.</p>
                </div>
                <ul className="divide-y divide-border">
                    {filtered.map((row) => {
                        const Icon = CATEGORY_ICON[row.category as keyof typeof CATEGORY_ICON] ?? FileText;
                        return (
                            <li key={row.id} className="flex items-start gap-3 px-4 py-3">
                                <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary"><Icon className="h-4 w-4" aria-hidden="true" /></span>
                                <div className="min-w-0 flex-1">
                                    <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                                        <p className="ds-type-body font-semibold text-foreground">{row.title}</p>
                                        <time dateTime={row.timestamp} className="shrink-0 ds-type-label tabular-nums text-muted-foreground">{new Date(row.timestamp).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</time>
                                    </div>
                                    {row.note && <p className="mt-0.5 ds-type-label text-muted-foreground">{row.note}</p>}
                                    <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 ds-type-label text-muted-foreground">
                                        <span className="inline-flex items-center gap-1 font-medium text-foreground"><UserCircle className="h-4 w-4 text-primary" aria-hidden="true" />{row.user}</span>
                                        <span>{AUDIT_CATEGORY_LABELS[row.category] ?? row.category}</span>
                                        {row.ip && <span>IP {row.ip}</span>}
                                    </p>
                                </div>
                            </li>
                        );
                    })}
                </ul>
                {filtered.length === 0 && (
                    <p className="p-10 text-center ds-type-body text-muted-foreground">{term ? 'Nada encontrado com essa busca.' : 'Nenhum registro ainda.'}</p>
                )}
            </div>
        </div>
    );
};
