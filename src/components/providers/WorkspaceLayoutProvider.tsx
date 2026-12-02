'use client';

import { createContext, useContext } from 'react';
import type { WorkspaceLayout } from '@/config/workspace';

const WorkspaceLayoutContext = createContext<WorkspaceLayout>('sales');

/** The organization's shell layout, for screens shared by both layouts. */
export function WorkspaceLayoutProvider({ layout, children }: { layout: WorkspaceLayout; children: React.ReactNode }) {
    return <WorkspaceLayoutContext.Provider value={layout}>{children}</WorkspaceLayoutContext.Provider>;
}

export const useWorkspaceLayout = (): WorkspaceLayout => useContext(WorkspaceLayoutContext);
