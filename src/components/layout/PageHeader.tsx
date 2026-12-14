'use client';

import React from 'react';
import { usePathname } from 'next/navigation';
import { Typography } from '@/components/ui/typography';
import { useBillingOnly, useWorkspaceLayout } from '@/components/providers/WorkspaceLayoutProvider';
import { BILLING_NAVIGATION, WORKSPACE_NAVIGATION, activeNavHref } from '@/config/workspace';
import { NAV_ICONS } from './nav-icons';
import { cn } from '@/lib/utils';

interface PageHeaderProps {
    title: string;
    description?: string;
    children?: React.ReactNode;
}

export function PageHeader({ title, description, children }: PageHeaderProps) {
    const layout = useWorkspaceLayout();
    const billingOnly = useBillingOnly();
    const pathname = usePathname();
    const care = layout === 'care';
    // Care pages carry the icon of their menu destination next to the title.
    const navigation = billingOnly ? BILLING_NAVIGATION : WORKSPACE_NAVIGATION.care;
    const href = care ? activeNavHref(navigation, pathname || '') : null;
    const item = href ? navigation.sections.flatMap((section) => section.items).find((entry) => entry.href === href) : null;
    const Icon = item ? NAV_ICONS[item.icon] : null;

    return (
        <div data-slot="crm-page-header" className="relative z-10 -mx-3 flex flex-col gap-[var(--ds-page-header-gap)] border-b border-border bg-background ds-page-header sm:-mx-4 md:sticky md:top-0 md:z-20 lg:-mx-6 md:flex-row md:items-center md:justify-between">
            <div className={cn('min-w-0', care ? 'flex items-center gap-3' : 'space-y-1')}>
                {Icon && (
                    <span aria-hidden="true" className="hidden size-10 shrink-0 items-center justify-center rounded-[var(--radius-control)] border border-border bg-surface-subtle text-foreground sm:flex">
                        <Icon className="size-5" />
                    </span>
                )}
                <div className={cn('min-w-0', care && 'space-y-0.5')}>
                    <Typography as="h1" variant="pageTitle" className={care ? 'ds-care-page-title' : undefined}>{title}</Typography>
                    {description && (
                        <Typography as="p" variant="body" className="max-w-3xl text-muted-foreground">
                            {description}
                        </Typography>
                    )}
                </div>
            </div>
            
            {/* Action Items (Buttons, Filters, Toolbars) */}
            {children && (
                <div data-slot="crm-page-actions" className="flex min-w-0 flex-wrap items-center gap-2 md:justify-end">
                    {children}
                </div>
            )}
        </div>
    );
}
