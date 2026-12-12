import { Profile } from './profile';

export type { Profile };

export type Role = 'admin' | 'manager' | 'vendedor' | 'support' | 'therapist' | 'finance';

export type Permission =
    | 'leads:view_all'
    | 'leads:create'
    | 'leads:edit'
    | 'leads:delete'
    | 'deals:view_all'
    | 'deals:create'
    | 'deals:edit'
    | 'deals:delete'
    | 'deals:change_owner'
    | 'products:create'
    | 'products:edit'
    | 'products:delete'
    | 'clients:view_all'
    | 'settings:manage_users'
    | 'settings:configure_pipeline'
    | 'settings:manage_organization'
    | 'integrations:manage'
    | 'audit:view'
    | 'billing:view'
    | 'billing:confirm'
    | 'goals:manage';

export interface AuthContextType {
    user: { id: string; email?: string } | null;
    profile: Profile | null;
    loading: boolean;
    isAdmin: boolean;
    isManager: boolean;
    signOut: () => Promise<void>;
}
