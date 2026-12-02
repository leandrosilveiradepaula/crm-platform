'use client';

import { useState, useMemo, useEffect } from 'react';
import {
    Plus, Search, Calendar as CalendarIcon, CheckCircle2, Clock, AlertCircle, Users, Phone, Mail, FileText, Circle, MoreHorizontal, Edit, Trash2,
    MessageSquare, CheckSquare, Loader2, ArrowRight, LayoutGrid, List, Filter,
    Activity as ActivityIcon, Clock3, AlertTriangle, CalendarCheck
} from 'lucide-react';
import type { Activity, ActivityType, ActivityStatus, ActivityPriority } from '@/types/activity';
// import { useActivities } from '../hooks/useActivities'; // Replaced by inline logic
import { getActivities, createActivity, updateActivity, deleteActivity, evaluateInactiveDeals } from './actions';
import { CalendarView } from './components/CalendarView';
import { ActivityModal } from './components/ActivityModal';
import { AiSuggestionsPanel } from '@/components/activities/AiSuggestionsPanel';
import { ThemeInput, ThemeSelect } from '@/components/ui/theme/ThemeComponents';
import { PageHeader } from '@/components/layout/PageHeader';
import { FilterBar } from '@/components/layout/FilterBar';
import { StatsGrid, type StatItem } from '@/components/layout/StatsGrid';
import { Button } from '@/components/ui/button';
import Link from 'next/link';
import { useWorkspaceLayout } from '@/components/providers/WorkspaceLayoutProvider';

type ViewMode = 'list' | 'calendar';

export function ActivitiesClientPage() {
    // The care layout lists the team's tasks with the person they are about;
    // deal suggestions and links belong to the sales layout.
    const care = useWorkspaceLayout() === 'care';
    // State replacement for useActivities
    const [activities, setActivities] = useState<Activity[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    const [viewMode, setViewMode] = useState<ViewMode>('list');
    const [searchTerm, setSearchTerm] = useState('');
    const [filterStatus, setFilterStatus] = useState<ActivityStatus | 'all'>('all');
    const [filterType, setFilterType] = useState<ActivityType | 'all'>('all');
    const [showNewModal, setShowNewModal] = useState(false);
    const [editingActivity, setEditingActivity] = useState<Activity | null>(null);

    const fetchData = async () => {
        setLoading(true);
        try {
            const data = await getActivities();
            setActivities(data);
            setError(null);
        } catch (err: any) {
            console.error(err);
            setError('Não foi possível carregar as tarefas.');
        } finally {
            setLoading(false);
        }
    };

    useEffect(() => {
        fetchData();
        // Evaluate inactive deals on module load
        if (!care) evaluateInactiveDeals().catch(console.error);
    }, [care]);

    // Wrappers for actions
    const handleAddActivity = async (data: any) => {
        await createActivity(data);
        await fetchData();
    };

    const handleUpdateActivity = async (id: string, data: any) => {
        await updateActivity(id, data);
        await fetchData();
    };

    const handleDeleteActivity = async (id: string) => {
        await deleteActivity(id);
        await fetchData();
    };

    const handleToggleComplete = async (id: string) => {
        const activity = activities.find(a => a.id === id);
        if (!activity) return;

        await updateActivity(id, {
            status: activity.status === 'completed' ? 'pending' : 'completed',
            completedAt: activity.status === 'completed' ? undefined : new Date().toISOString()
        });
        await fetchData();
    };

    // Estatísticas
    const stats = useMemo(() => {
        const now = new Date();
        const today = now.toISOString().split('T')[0];

        return {
            total: activities.length,
            pending: activities.filter(a => a.status === 'pending').length,
            completed: activities.filter(a => a.status === 'completed').length,
            overdue: activities.filter(a =>
                a.status === 'pending' && a.dueDate && a.dueDate < today
            ).length,
            today: activities.filter(a => a.dueDate === today).length
        };
    }, [activities]);

    // Filtros
    const filteredActivities = useMemo(() => {
        // Ensure activities is an array
        const safeActivities = Array.isArray(activities) ? activities : [];
        return safeActivities.filter(activity => {
            const matchesSearch =
                (activity.title || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
                (activity.description || '').toLowerCase().includes(searchTerm.toLowerCase()) ||
                (activity.leadName || '').toLowerCase().includes(searchTerm.toLowerCase());
            const matchesStatus = filterStatus === 'all' || activity.status === filterStatus;
            const matchesType = filterType === 'all' || activity.type === filterType;

            return matchesSearch && matchesStatus && matchesType;
        });
    }, [activities, searchTerm, filterStatus, filterType]);

    // Agrupar por data
    const groupedActivities = useMemo(() => {
        const groups: Record<string, Activity[]> = {
            overdue: [],
            today: [],
            tomorrow: [],
            thisWeek: [],
            later: [],
            completed: []
        };

        const now = new Date();
        const today = now.toISOString().split('T')[0];
        const tomorrow = new Date(now.getTime() + 86400000).toISOString().split('T')[0];
        const weekEnd = new Date(now.getTime() + 604800000).toISOString().split('T')[0];

        filteredActivities.forEach(activity => {
            if (activity.status === 'completed') {
                groups.completed.push(activity);
            } else if (activity.dueDate) {
                if (activity.dueDate < today) {
                    groups.overdue.push(activity);
                    // Sort overdue by date ascending (oldest first)
                    groups.overdue.sort((a, b) => (a.dueDate || '') > (b.dueDate || '') ? 1 : -1);
                } else if (activity.dueDate === today) {
                    groups.today.push(activity);
                } else if (activity.dueDate === tomorrow) {
                    groups.tomorrow.push(activity);
                } else if (activity.dueDate <= weekEnd) {
                    groups.thisWeek.push(activity);
                } else {
                    groups.later.push(activity);
                }
            } else {
                groups.later.push(activity);
            }
        });

        return groups;
    }, [filteredActivities]);

    const getTypeIcon = (type: ActivityType) => {
        switch (type) {
            case 'meeting': return Users;
            case 'call': return Phone;
            case 'email': return Mail;
            case 'task': return CheckCircle2;
            case 'note': return FileText;
            default: return Circle;
        }
    };

    const handleSaveActivity = async (data: any) => {
        if (editingActivity) {
            await handleUpdateActivity(editingActivity.id, data);
        } else {
            await handleAddActivity(data);
        }
        setShowNewModal(false);
        setEditingActivity(null);
    };

    const handleDelete = async (id: string) => {
        if (confirm('Tem certeza que deseja excluir esta atividade?')) {
            await handleDeleteActivity(id);
        }
    };

    const formatDate = (dateStr: string) => {
        const date = new Date(dateStr);
        // Add offset to fix timezone issue if dateStr is simple YYYY-MM-DD
        const userTimezoneOffset = date.getTimezoneOffset() * 60000;
        const adjustedDate = new Date(date.getTime() + userTimezoneOffset);
        return adjustedDate.toLocaleDateString('pt-BR', { day: '2-digit', month: 'short' });
    };

    if (loading && activities.length === 0) {
        return (
            <div className="flex items-center justify-center h-full min-h-[400px]">
                <Loader2 className="h-8 w-8 animate-spin text-primary" />
            </div>
        );
    }

    return (
        <div className="space-y-6 pb-10">
            {error && (
                <div className="bg-destructive/10 border border-destructive/20 p-4 rounded-[var(--radius-panel)] flex items-center gap-3 text-destructive-readable animate-slide-up">
                    <AlertCircle className="h-5 w-5" />
                    <span className="text-body-ui font-medium">Erro ao sincronizar dados: {error}</span>
                </div>
            )}

            <PageHeader 
                title={care ? 'Tarefas' : 'Gestão de Atividades'}
                description={care ? 'Retornos, ligações e lembretes da equipe, com a pessoa de cada tarefa.' : 'Gerencie tarefas, reuniões e follow-ups'}
            >
                <Button 
                    onClick={() => {
                        setEditingActivity(null);
                        setShowNewModal(true);
                    }}
                    size="lg"
                >
                    <Plus />
                    {care ? 'Nova tarefa' : 'Nova Atividade'}
                </Button>
            </PageHeader>

            {/* AI Suggestions Panel */}
            {!care && <AiSuggestionsPanel onAccepted={fetchData} />}

            {/* KPI Cards */}
            <StatsGrid items={[
                {
                    label: "Todas",
                    value: stats.total,
                    description: care ? "Tarefas registradas" : "Atividades registradas",
                    icon: ActivityIcon,
                    color: "text-primary",
                    gradient: "from-primary/5 to-white dark:from-primary/10",
                    border: "border-primary/10"
                },
                {
                    label: "Pendentes",
                    value: stats.pending,
                    description: "Ainda a fazer",
                    icon: Clock3,
                    color: "text-warning-readable dark:text-warning-readable",
                    gradient: "from-warning-subtle to-white dark:from-warning/20",
                    border: "border-warning dark:border-warning/50"
                },
                {
                    label: "Atrasadas",
                    value: stats.overdue,
                    description: "Passaram do prazo",
                    icon: AlertTriangle,
                    color: "text-destructive-readable dark:text-destructive-readable",
                    gradient: "from-destructive-subtle to-white dark:from-destructive/20",
                    border: "border-destructive dark:border-destructive/50"
                },
                {
                    label: "Hoje",
                    value: stats.today,
                    description: "Com prazo hoje",
                    icon: CalendarCheck,
                    color: "text-primary dark:text-primary",
                    gradient: "from-surface-highlight to-white dark:from-primary/20",
                    border: "border-primary dark:border-primary/50"
                }
            ]} />

            {/* Filter Bar */}
            <FilterBar>
                <div className="relative flex-1 w-full group">
                    <Search className="absolute left-4 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground group-focus-within:text-primary transition-colors" />
                    <ThemeInput
                        aria-label={care ? "Buscar tarefas" : "Buscar atividades"}
                        placeholder={care ? "Buscar por tarefa ou pessoa" : "Buscar por título ou descrição"}
                        className="h-10 w-full pl-11"
                        value={searchTerm}
                        onChange={e => setSearchTerm(e.target.value)}
                    />
                </div>

                <div className="flex w-full min-w-0 flex-wrap items-center gap-2 md:w-auto">
                    <ThemeSelect
                        aria-label="Filtrar atividades por status"
                        value={filterStatus}
                        onChange={e => setFilterStatus(e.target.value as ActivityStatus | 'all')}
                        className="h-10 min-w-0 flex-1 basis-[8rem] md:w-auto md:flex-none"
                    >
                        <option value="all">Todas as situações</option>
                        <option value="pending">Pendente</option>
                        <option value="in_progress">Em andamento</option>
                        <option value="completed">Concluída</option>
                        <option value="cancelled">Cancelada</option>
                    </ThemeSelect>

                    <ThemeSelect
                        aria-label="Filtrar atividades por tipo"
                        value={filterType}
                        onChange={e => setFilterType(e.target.value as ActivityType | 'all')}
                        className="h-10 min-w-0 flex-1 basis-[8rem] md:w-auto md:flex-none"
                    >
                        <option value="all">Todos os tipos</option>
                        <option value="task">Tarefa</option>
                        <option value="meeting">Reunião</option>
                        <option value="call">Ligação</option>
                        <option value="email">E-mail</option>
                        <option value="note">Nota</option>
                    </ThemeSelect>

                    {/* View Toggle */}
                    <div role="group" aria-label="Modo de visualização" className="flex h-10 items-center gap-1 rounded-[var(--radius-control)] border border-border bg-muted p-1">
                        <button
                            type="button"
                            onClick={() => setViewMode('list')}
                            aria-label="Visualização em lista"
                            aria-pressed={viewMode === 'list'}
                            className={`focus-ring rounded-[var(--radius-control)] p-2 transition-colors ${viewMode === 'list'
                                ? 'bg-background text-foreground shadow-control-ui'
                                : 'text-muted-foreground hover:text-foreground'
                                }`}
                        >
                            <List className="h-4 w-4" />
                        </button>
                        <button
                            type="button"
                            onClick={() => setViewMode('calendar')}
                            aria-label="Visualização em calendário"
                            aria-pressed={viewMode === 'calendar'}
                            className={`focus-ring rounded-[var(--radius-control)] p-2 transition-colors ${viewMode === 'calendar'
                                ? 'bg-background text-foreground shadow-control-ui'
                                : 'text-muted-foreground hover:text-foreground'
                                }`}
                        >
                            <CalendarIcon className="h-4 w-4" />
                        </button>
                    </div>
                </div>
            </FilterBar>

            {/* Activities List */}
            {viewMode === 'list' && (
                <div className="space-y-8">
                    {Object.entries(groupedActivities).map(([group, items]) => {
                        if (items.length === 0) return null;

                        const groupTitles: Record<string, string> = {
                            overdue: 'Atrasadas',
                            today: 'Hoje',
                            tomorrow: 'Amanhã',
                            thisWeek: 'Esta semana',
                            later: 'Mais adiante ou sem data',
                            completed: 'Concluídas recentemente'
                        };

                        const groupColors: Record<string, string> = {
                            overdue: 'text-destructive-readable',
                            today: 'text-primary',
                            tomorrow: 'text-muted-foreground',
                            thisWeek: 'text-muted-foreground',
                            later: 'text-muted-foreground',
                            completed: 'text-success-readable'
                        };

                        return (
                            <div key={group} className="animate-in fade-in slide-in-from-bottom-4 duration-500">
                                <h2 className={`text-metadata-ui font-black tracking-normal mb-4 flex items-center gap-2 ${groupColors[group]}`}>
                                    <span className="w-1.5 h-1.5 rounded-full bg-current"></span>
                                    {groupTitles[group]}
                                    <span className="ml-1 text-foreground">({items.length})</span>
                                </h2>
                                <div className="space-y-3">
                                    {items.map(activity => {
                                        const TypeIcon = getTypeIcon(activity.type);
                                        // Fix date check to use ISO string comparison
                                        const nowStr = new Date().toISOString().split('T')[0];
                                        const isOverdue = activity.status === 'pending' && activity.dueDate && activity.dueDate < nowStr;

                                        const typeColors: Record<string, string> = {
                                            meeting: 'text-foreground bg-surface-subtle border-border',
                                            call: 'text-foreground bg-success-subtle border-border',
                                            email: 'text-foreground bg-surface-subtle border-border',
                                            task: 'text-foreground bg-warning-subtle border-border',
                                            note: 'text-foreground bg-surface-subtle border-border'
                                        };

                                        const priorityColors: Record<string, string> = {
                                            urgent: 'text-foreground bg-destructive-subtle border border-destructive/30',
                                            high: 'text-foreground bg-warning-subtle border border-warning/30',
                                            medium: 'text-foreground bg-warning-subtle border border-border',
                                            low: 'text-foreground bg-surface-subtle border border-border'
                                        };

                                        return (
                                            <div
                                                key={activity.id}
                                                className={`glass-card p-5 rounded-[var(--radius-panel)] bg-card border border-border hover:border-primary/50 hover:shadow-card-ui hover:shadow-primary/10 cursor-pointer group transition-all duration-300 relative overflow-hidden ${activity.status === 'completed' ? 'opacity-40 hover:opacity-60' : ''
                                                    } ${isOverdue ? 'border-l-4 border-l-red-500' : ''}`}
                                                onClick={() => {
                                                    setEditingActivity(activity);
                                                    setShowNewModal(true);
                                                }}
                                            >
                                                {/* Ambient Glow */}
                                                <div className="absolute top-0 right-0 w-24 h-24 bg-surface-subtle opacity-0 group-hover:opacity-100 transition-opacity rounded-full -mr-10 -mt-10" />
                                                
                                                <div className="flex items-start gap-5 relative z-10">
                                                    {/* Checkbox */}
                                                    <button
                                                        type="button"
                                                        aria-label={activity.status === 'completed' ? 'Reabrir atividade' : 'Concluir atividade'}
                                                        onClick={(e) => {
                                                            e.stopPropagation();
                                                            handleToggleComplete(activity.id);
                                                        }}
                                                        className="mt-1 flex-shrink-0"
                                                    >
                                                        {activity.status === 'completed' ? (
                                                            <CheckCircle2 className="h-6 w-6 text-success" />
                                                        ) : (
                                                            <Circle className="h-6 w-6 text-muted-foreground group-hover:text-primary transition-colors" />
                                                        )}
                                                    </button>

                                                    {/* Content */}
                                                    <div className="flex-1 min-w-0">
                                                        <div className="flex flex-col md:flex-row md:items-start justify-between gap-4">
                                                            <div className="flex-1">
                                                                <h3 className={`text-section-title font-bold text-foreground mb-2 ${activity.status === 'completed' ? 'line-through text-muted-foreground' : ''}`}>
                                                                    {activity.title}
                                                                </h3>
                                                                {activity.description && (
                                                                    <p className="text-body-ui text-muted-foreground mb-3 line-clamp-2 font-medium">{activity.description}</p>
                                                                )}

                                                                <div className="flex flex-wrap items-center gap-3">
                                                                    {/* Type Badge */}
                                                                    <span className={`px-2.5 py-1 rounded-[var(--radius-control)] border text-metadata-ui font-black tracking-normal flex items-center gap-1.5 ${typeColors[activity.type]}`}>
                                                                        <TypeIcon className="h-3 w-3" />
                                                                        {activity.type === 'meeting' && 'Reunião'}
                                                                        {activity.type === 'call' && 'Ligação'}
                                                                        {activity.type === 'email' && 'Email'}
                                                                        {activity.type === 'task' && 'Tarefa'}
                                                                        {activity.type === 'note' && 'Nota'}
                                                                    </span>

                                                                    {/* Priority */}
                                                                    <span className={`px-2.5 py-1 rounded-[var(--radius-control)] text-metadata-ui font-black tracking-normal ${priorityColors[activity.priority]}`}>
                                                                        {activity.priority === 'urgent' && '🔥 Urgente'}
                                                                        {activity.priority === 'high' && 'Alta'}
                                                                        {activity.priority === 'medium' && 'Média'}
                                                                        {activity.priority === 'low' && 'Baixa'}
                                                                    </span>

                                                                    {/* Date & Time */}
                                                                    {activity.dueDate && (
                                                                        <span className="flex items-center gap-1.5 text-muted-foreground bg-card/5 px-2.5 py-1 rounded-[var(--radius-control)] border border-white/5 text-metadata-ui font-bold">
                                                                            <CalendarIcon className="h-3.5 w-3.5" />
                                                                            {formatDate(activity.dueDate)}
                                                                            {activity.dueTime && (
                                                                                <>
                                                                                    <span className="w-1 h-1 rounded-full bg-muted" />
                                                                                    {activity.dueTime}
                                                                                </>
                                                                            )}
                                                                        </span>
                                                                    )}

                                                                    {/* Assignee */}
                                                                    <span className="bg-card/5 px-2.5 py-1 rounded-[var(--radius-control)] border border-white/5 text-metadata-ui font-black text-muted-foreground tracking-normal flex items-center gap-1">
                                                                        <Users className="h-3 w-3" />
                                                                        {activity.assigneeName || (activity.assignedTo ? 'Equipe' : 'Sem responsável')}
                                                                    </span>

                                                                    {/* Person of the journey */}
                                                                    {activity.leadId && activity.leadName && (
                                                                        <Link href={`/leads?lead=${encodeURIComponent(activity.leadId)}`} onClick={(e) => e.stopPropagation()} className="focus-ring bg-primary/10 px-2.5 py-1 rounded-[var(--radius-control)] border border-border text-metadata-ui font-black text-foreground tracking-normal flex items-center gap-1 hover:underline">
                                                                            <Users className="h-3 w-3" />
                                                                            {activity.leadName}
                                                                        </Link>
                                                                    )}

                                                                    {/* Linked Deal */}
                                                                    {activity.dealTitle && (
                                                                        <span className="bg-surface-subtle px-2.5 py-1 rounded-[var(--radius-control)] border border-border text-metadata-ui font-black text-foreground tracking-normal flex items-center gap-1">
                                                                            <List className="h-3 w-3" />
                                                                            {activity.dealTitle}
                                                                        </span>
                                                                    )}

                                                                    {/* Linked Account */}
                                                                    {activity.customerName && (
                                                                        <span className="bg-success-subtle px-2.5 py-1 rounded-[var(--radius-control)] border border-border text-metadata-ui font-black text-foreground tracking-normal flex items-center gap-1">
                                                                            <Users className="h-3 w-3" />
                                                                            {activity.customerName}
                                                                        </span>
                                                                    )}
                                                                </div>
                                                            </div>

                                                            {/* Actions */}
                                                            <div className="flex gap-2">
                                                                <button
                                                                    type="button"
                                                                    aria-label="Editar atividade"
                                                                    onClick={(e) => {
                                                                        e.stopPropagation();
                                                                        setEditingActivity(activity);
                                                                        setShowNewModal(true);
                                                                    }}
                                                                    className="p-2 bg-muted/50 hover:bg-primary/10 rounded-[var(--radius-panel)] text-muted-foreground hover:text-primary transition-colors border border-border"
                                                                >
                                                                    <Edit className="h-4 w-4" />
                                                                </button>
                                                                <button
                                                                    type="button"
                                                                    aria-label="Excluir atividade"
                                                                    onClick={(e) => {
                                                                        e.stopPropagation();
                                                                        handleDelete(activity.id);
                                                                    }}
                                                                    className="p-2 bg-card/5 hover:bg-destructive/10 rounded-[var(--radius-panel)] text-muted-foreground hover:text-destructive-readable transition-colors border border-white/5"
                                                                >
                                                                    <Trash2 className="h-4 w-4" />
                                                                </button>
                                                            </div>
                                                        </div>
                                                    </div>
                                                </div>
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>
                        );
                    })}

                    {filteredActivities.length === 0 && (
                        <div className="text-center py-20 bg-card rounded-[var(--radius-panel)] border border-border border-dashed">
                            <div className="inline-flex items-center justify-center w-20 h-20 rounded-full bg-muted mb-6 border border-border animate-pulse">
                                <List className="h-10 w-10 text-muted-foreground" />
                            </div>
                            <h2 className="text-section-title font-black text-foreground mb-2 tracking-tight">{care ? 'Nenhuma tarefa encontrada' : 'Nenhuma atividade encontrada'}</h2>
                            <p className="text-muted-foreground font-medium">{care ? 'Ajuste os filtros ou crie uma tarefa nova.' : 'Tente ajustar os filtros ou criar uma nova atividade para começar.'}</p>
                        </div>
                    )}
                </div>
            )}

            {/* Calendar View */}
            {viewMode === 'calendar' && (
                <CalendarView
                    activities={filteredActivities}
                    onActivityClick={(activity) => {
                        setEditingActivity(activity);
                        setShowNewModal(true);
                    }}
                />
            )}

            {/* Modal */}
            <ActivityModal
                isOpen={showNewModal || !!editingActivity}
                onClose={() => {
                    setShowNewModal(false);
                    setEditingActivity(null);
                }}
                onSave={handleSaveActivity}
                onDelete={handleDeleteActivity}
                activity={editingActivity}
            />
        </div>
    );
}
