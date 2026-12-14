'use client';

import { createContext, useContext } from 'react';
import { usesReceptionMenu, type WorkspaceLayout } from '@/config/workspace';
import { useAuth } from '@/hooks/useAuth';

const WorkspaceLayoutContext = createContext<WorkspaceLayout>('sales');
const ReceptionMenuContext = createContext<boolean>(true);
const ProfessionalOnlyContext = createContext<boolean>(false);
const BillingOnlyContext = createContext<boolean>(false);

/** The organization's shell layout, for screens shared by both layouts. */
export function WorkspaceLayoutProvider({ layout, receptionMenu = true, professionalOnly = false, billingOnly = false, children }: { layout: WorkspaceLayout; receptionMenu?: boolean; professionalOnly?: boolean; billingOnly?: boolean; children: React.ReactNode }) {
    return (
        <WorkspaceLayoutContext.Provider value={layout}>
            <ReceptionMenuContext.Provider value={receptionMenu}>
                <ProfessionalOnlyContext.Provider value={layout === 'care' && professionalOnly}>
                    <BillingOnlyContext.Provider value={billingOnly}>{children}</BillingOnlyContext.Provider>
                </ProfessionalOnlyContext.Provider>
            </ReceptionMenuContext.Provider>
        </WorkspaceLayoutContext.Provider>
    );
}

/** The signed-in user only attends patients (linked professional without `leads:edit`): the menu shows Minha agenda alone. */
export const useProfessionalOnly = (): boolean => useContext(ProfessionalOnlyContext);
export const useBillingOnly = (): boolean => useContext(BillingOnlyContext);

export const useWorkspaceLayout = (): WorkspaceLayout => useContext(WorkspaceLayoutContext);

/**
 * True for the reception team in the service layout (unless the organization
 * turned the short menu off): screens then show their simple version, with
 * fewer filters and every button named. Administrators and managers keep the
 * full version. Display only: permissions are checked on the server.
 */
export function useReceptionMode(): boolean {
    const layout = useContext(WorkspaceLayoutContext);
    const receptionMenu = useContext(ReceptionMenuContext);
    const professionalOnly = useContext(ProfessionalOnlyContext);
    const { profile } = useAuth();
    return layout === 'care' && usesReceptionMenu(profile?.role, receptionMenu, professionalOnly);
}
