import React from 'react';
import { Shield, Briefcase, Wallet, User, Stethoscope, Eye } from 'lucide-react';
import { useWorkspaceLayout } from '@/components/providers/WorkspaceLayoutProvider';
import { teamRoles, type TeamRoleIcon, type TeamRoleTone } from '@/config/team-roles';

interface RoleSelectProps {
    /** Screen id of the chosen role ("sales" for reception / seller). */
    value: string;
    onChange: (role: string) => void;
    disabled?: boolean;
}

const ICONS: Record<TeamRoleIcon, React.ComponentType<{ className?: string }>> = {
    shield: Shield, briefcase: Briefcase, wallet: Wallet, user: User, stethoscope: Stethoscope, eye: Eye,
};

const TONES: Record<TeamRoleTone, { icon: string; selected: string }> = {
    info: { icon: 'text-info', selected: 'border-info bg-info/10 ring-info' },
    primary: { icon: 'text-primary', selected: 'border-primary bg-primary/10 ring-primary' },
    success: { icon: 'text-success-readable', selected: 'border-success bg-success/10 ring-success' },
    accent: { icon: 'text-foreground', selected: 'border-person-3 bg-person-3/10 ring-person-3' },
    warning: { icon: 'text-warning-readable', selected: 'border-warning bg-warning/10 ring-warning' },
};

/**
 * One access profile per person: permissions come from a single role, so the
 * choice is a radio group (choosing two never added permissions).
 */
export const RoleSelect: React.FC<RoleSelectProps> = ({ value, onChange, disabled = false }) => {
    const care = useWorkspaceLayout() === 'care';
    const roles = teamRoles(care);

    return (
        <div role="radiogroup" aria-label="Perfil de acesso" className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {roles.map((role) => {
                const isSelected = value === role.id;
                const tone = TONES[role.tone];
                const Icon = ICONS[role.icon];
                return (
                    <button
                        key={role.id}
                        type="button"
                        role="radio"
                        aria-checked={isSelected}
                        disabled={disabled}
                        onClick={() => onChange(role.id)}
                        className={`group relative rounded-[var(--radius-panel)] border p-4 text-left transition-all duration-200 focus-ring disabled:cursor-not-allowed disabled:opacity-60 ${isSelected
                            ? `${tone.selected} ring-1`
                            : 'border-border bg-card hover:border-foreground/20 hover:bg-muted/50'}`}
                    >
                        <div className="flex items-start gap-3">
                            <div className={`rounded-[var(--radius-control)] p-2 transition-colors ${isSelected ? 'bg-card' : 'bg-muted/50 group-hover:bg-muted'}`}>
                                <Icon className={`h-5 w-5 ${isSelected ? tone.icon : 'text-muted-foreground group-hover:text-foreground'}`} />
                            </div>
                            <div>
                                <div className="text-body-ui font-bold text-foreground">{role.label}</div>
                                <div className={`mt-1 text-metadata-ui leading-relaxed ${isSelected ? 'text-foreground/80' : 'text-muted-foreground'}`}>
                                    {role.description}
                                </div>
                            </div>
                        </div>
                    </button>
                );
            })}
        </div>
    );
};
