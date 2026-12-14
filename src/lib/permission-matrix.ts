import type { Permission, Role } from '@/types/auth';

/**
 * One permission matrix shared by browser presentation and server enforcement.
 * This does not grant authority to the browser: server requests must separately
 * authenticate the signed session and read the active role from profiles.
 */
export const ROLE_PERMISSIONS: Readonly<Record<Role, readonly Permission[]>> = {
  admin: [
    'leads:view_all', 'leads:create', 'leads:edit', 'leads:delete',
    'deals:view_all', 'deals:create', 'deals:edit', 'deals:delete',
    'deals:change_owner',
    'products:create', 'products:edit', 'products:delete',
    'clients:view_all',
    'settings:manage_users', 'settings:configure_pipeline',
    'settings:manage_organization', 'integrations:manage', 'audit:view',
    'goals:manage', 'billing:view', 'billing:confirm',
  ],
  manager: [
    'leads:view_all', 'leads:create', 'leads:edit', 'leads:delete',
    'deals:view_all', 'deals:create', 'deals:edit', 'deals:delete',
    'deals:change_owner', 'clients:view_all',
    'settings:configure_pipeline', 'goals:manage', 'billing:view',
  ],
  vendedor: [
    'leads:create', 'leads:edit',
    'deals:create', 'deals:edit',
    'products:create', 'products:edit', 'products:delete',
    'clients:view_all',
  ],
  support: ['clients:view_all'],
  // Therapist / psychologist: no CRM permission at all. They only reach
  // "Minha agenda" (their own linked professional) and, through the link,
  // their own session notes. Every other server action refuses them.
  therapist: [],
  // Financial staff can see the financial review and confirm verified receipts only.
  finance: ['billing:view', 'billing:confirm'],
};

/**
 * Roles confined to their own agenda. The server refuses every other request
 * from them (requireSessionContext) and the shell shows only "Minha agenda".
 */
export const OWN_AGENDA_ONLY_ROLES: readonly Role[] = ['therapist'];

export function isOwnAgendaOnlyRole(role: string | null | undefined): boolean {
  return typeof role === 'string' && (OWN_AGENDA_ONLY_ROLES as readonly string[]).includes(role);
}

/** Financial users cannot use the rest of the CRM session surface. */
export function isBillingOnlyRole(role: string | null | undefined): boolean {
  return role === 'finance';
}

export function roleAllowsPermission(role: string | null | undefined, permission: Permission): boolean {
  if (!role || !Object.prototype.hasOwnProperty.call(ROLE_PERMISSIONS, role)) return false;
  return ROLE_PERMISSIONS[role as Role].includes(permission);
}

/** Roles an invitation may grant, as the matrix names them. The screens call the seller role "sales". */
export function invitationRole(role: unknown): Role | null {
  const value = role === 'sales' ? 'vendedor' : role;
  return typeof value === 'string' && Object.prototype.hasOwnProperty.call(ROLE_PERMISSIONS, value) ? value as Role : null;
}
