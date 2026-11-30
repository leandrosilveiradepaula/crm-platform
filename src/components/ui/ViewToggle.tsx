'use client';

import { Kanban, LayoutGrid, List } from 'lucide-react';
import { cn } from '@/lib/utils';

export type ViewMode = 'cards' | 'list';
/** Screens with a Kanban board add a third mode. */
export type BoardViewMode = ViewMode | 'board';

interface ViewToggleProps<V extends BoardViewMode> {
    view: V;
    onViewChange: (view: V) => void;
    className?: string;
    gridLabel?: string;
    /** When set, shows a Kanban button first; only for `BoardViewMode` state. */
    boardLabel?: V extends ViewMode ? never : string;
}

export function ViewToggle<V extends BoardViewMode = ViewMode>({ view, onViewChange, className, gridLabel = 'Visualização em cards', boardLabel }: ViewToggleProps<V>) {
    return (
        <div role="group" aria-label="Modo de visualização" className={cn('flex items-center rounded-[var(--radius-control)] border border-border bg-muted p-[var(--ds-toggle-container-padding)] gap-0.5', className)}>
            {boardLabel && (
                <button
                    type="button"
                    onClick={() => onViewChange('board' as V)}
                    title={boardLabel}
                    aria-label={boardLabel}
                    aria-pressed={view === 'board'}
                    className={cn(
                        'focus-ring rounded-[var(--radius-control)] p-[var(--ds-toggle-icon-padding)] transition-colors',
                        view === 'board'
                            ? 'bg-background shadow-control-ui text-foreground'
                            : 'text-muted-foreground hover:text-foreground'
                    )}
                >
                    <Kanban className="h-4 w-4" />
                </button>
            )}
            <button
                type="button"
                onClick={() => onViewChange('cards' as V)}
                title={gridLabel}
                aria-label={gridLabel}
                aria-pressed={view === 'cards'}
                className={cn(
                    'focus-ring rounded-[var(--radius-control)] p-[var(--ds-toggle-icon-padding)] transition-colors',
                    view === 'cards'
                        ? 'bg-background shadow-control-ui text-foreground'
                        : 'text-muted-foreground hover:text-foreground'
                )}
            >
                <LayoutGrid className="h-4 w-4" />
            </button>
            <button
                type="button"
                onClick={() => onViewChange('list' as V)}
                title="Visualização em lista"
                aria-label="Visualização em lista"
                aria-pressed={view === 'list'}
                className={cn(
                    'focus-ring rounded-[var(--radius-control)] p-[var(--ds-toggle-icon-padding)] transition-colors',
                    view === 'list'
                        ? 'bg-background shadow-control-ui text-foreground'
                        : 'text-muted-foreground hover:text-foreground'
                )}
            >
                <List className="h-4 w-4" />
            </button>
        </div>
    );
}
