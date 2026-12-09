'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { CalendarX, ExternalLink, MessagesSquare, Smile, Tv, Users } from 'lucide-react';
import { cn } from '@/lib/utils';
import { useAuth } from '@/hooks/useAuth';
import { useWorkspaceLayout } from '@/components/providers/WorkspaceLayoutProvider';

const TABS = [
    { href: '/leads/indicadores', label: 'Pacientes', icon: Users, admin: false },
    { href: '/atendimento/estatisticas', label: 'Conversas', icon: MessagesSquare, admin: false },
    { href: '/leads/indicadores/cancelamentos', label: 'Cancelamentos e faltas', icon: CalendarX, admin: true },
    { href: '/leads/indicadores/satisfacao', label: 'Satisfação', icon: Smile, admin: false },
] as const;

/**
 * "Relatórios" of the service layout: the numbers that used to be two menu
 * items (Indicadores and Estatísticas) and three buttons, as one row of tabs.
 * Display only: each page checks who may see it.
 */
export function ReportsTabs() {
    const pathname = usePathname();
    const layout = useWorkspaceLayout();
    const { isAdmin } = useAuth();
    if (layout !== 'care') return null;
    const tabs = TABS.filter((tab) => !tab.admin || isAdmin);
    return (
        <nav aria-label="Relatórios" className="-mb-2 flex flex-wrap items-center gap-2 overflow-x-auto" data-qa-region="reports-tabs">
            {tabs.map((tab) => {
                const active = pathname === tab.href;
                const Icon = tab.icon;
                return (
                    <Link key={tab.href} href={tab.href} aria-current={active ? 'page' : undefined}
                        className={cn('focus-ring inline-flex h-10 shrink-0 items-center gap-2 rounded-full border px-4 ds-type-control transition-colors',
                            active ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card text-foreground hover:bg-muted')}>
                        <Icon className="h-4 w-4" aria-hidden="true" />{tab.label}
                    </Link>
                );
            })}
            {isAdmin && (
                <Link href="/painel" target="_blank" rel="noopener"
                    className="focus-ring inline-flex h-10 shrink-0 items-center gap-2 rounded-full border border-border bg-card px-4 ds-type-control text-foreground transition-colors hover:bg-muted">
                    <Tv className="h-4 w-4" aria-hidden="true" />Painel da TV<ExternalLink className="h-3.5 w-3.5 text-muted-foreground" aria-hidden="true" /><span className="sr-only"> (abre em outra aba)</span>
                </Link>
            )}
        </nav>
    );
}
