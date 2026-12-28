/**
 * Team roles as the Equipe screens show them. One list for the invitation,
 * the edit form and the team list, so the texts never drift apart.
 *
 * `id` is what the screens send; the permission matrix stores the seller /
 * reception role as "vendedor" (see invitationRole). The texts describe what
 * the permission matrix really allows: change both together.
 */
export type TeamRoleId = 'admin' | 'manager' | 'finance' | 'sales' | 'therapist' | 'support';
export type TeamRoleIcon = 'shield' | 'briefcase' | 'wallet' | 'user' | 'stethoscope' | 'eye';
export type TeamRoleTone = 'info' | 'primary' | 'success' | 'accent' | 'warning';

export interface TeamRole {
    id: TeamRoleId;
    label: string;
    description: string;
    icon: TeamRoleIcon;
    tone: TeamRoleTone;
}

const CARE_ROLES: readonly TeamRole[] = [
    { id: 'admin', label: 'Administrador', icon: 'shield', tone: 'info',
        description: 'Pode tudo: configurações da clínica, equipe, agenda e todos os dados.' },
    { id: 'manager', label: 'Gerente', icon: 'briefcase', tone: 'primary',
        description: 'Coordena o atendimento: conversas, agenda, jornada e indicadores. Não mexe na equipe nem nas configurações.' },
    { id: 'finance', label: 'Financeiro', icon: 'wallet', tone: 'warning',
        description: 'Consulta a revisão financeira e confirma pagamentos após conferência no banco. Não acessa os demais dados da clínica.' },
    { id: 'sales', label: 'Recepção', icon: 'user', tone: 'success',
        description: 'Atende conversas, agenda e tarefas. Vê o menu simples da recepção.' },
    { id: 'therapist', label: 'Terapeuta', icon: 'stethoscope', tone: 'accent',
        description: 'Vê só a própria agenda: pacientes do dia, presença e online ou presencial. Não vê conversas nem outros pacientes.' },
    { id: 'support', label: 'Consulta', icon: 'eye', tone: 'warning',
        description: 'Só consulta: vê a lista e a ficha dos pacientes, as tarefas e os relatórios, sem alterar nada. Não abre conversas nem a agenda da recepção.' },
];

const SALES_ROLES: readonly TeamRole[] = [
    { id: 'admin', label: 'Administrador', icon: 'shield', tone: 'info',
        description: 'Acesso total a todas as configurações e dados.' },
    { id: 'manager', label: 'Gerente', icon: 'briefcase', tone: 'primary',
        description: 'Visão de toda a equipe, metas e relatórios. Não mexe na equipe nem nas configurações.' },
    { id: 'finance', label: 'Financeiro', icon: 'wallet', tone: 'warning',
        description: 'Consulta a revisão financeira e confirma pagamentos após conferência no banco. Não acessa os demais dados da clínica.' },
    { id: 'sales', label: 'Vendedor', icon: 'user', tone: 'success',
        description: 'Trabalha os próprios leads, negócios e propostas.' },
    { id: 'support', label: 'Suporte', icon: 'eye', tone: 'warning',
        description: 'Consulta clientes e contratos, sem alterar.' },
];

/** Roles offered for this layout, in the order the screens list them. */
export function teamRoles(care: boolean): readonly TeamRole[] {
    return care ? CARE_ROLES : SALES_ROLES;
}

/** Screen id of a stored role: "vendedor" is "sales" on the screens. Unknown values stay as they are. */
export function teamRoleId(stored: string | null | undefined): string {
    if (stored === 'vendedor') return 'sales';
    return typeof stored === 'string' ? stored : '';
}

/** Label of a role (stored or screen id) for this layout. */
export function teamRoleLabel(role: string | null | undefined, care: boolean): string {
    const id = teamRoleId(role);
    return teamRoles(care).find((item) => item.id === id)?.label
        ?? CARE_ROLES.find((item) => item.id === id)?.label
        ?? 'Sem perfil definido';
}

/** Whether this role needs a professional of the Agenda to see anything. */
export const roleNeedsProfessional = (role: string | null | undefined) => teamRoleId(role) === 'therapist';
