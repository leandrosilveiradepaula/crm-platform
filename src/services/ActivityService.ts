import { createAdminClient } from '@/lib/supabase/admin';
import { Activity } from '@/types/activity';
import { normalizeCasing } from '@/lib/string-utils';

export class ActivityService {
    static async getActivities(userId: string, organizationId: string) {
        const supabase = createAdminClient();

        const { data: activitiesData, error } = await supabase
            .from('activities')
            .select('*')
            .eq('organization_id', organizationId)
            .order('"dueDate"', { ascending: true });

        if (error) {
            console.error('[ActivityService] activities fetch failed');
            return [];
        }

        const dealIds = activitiesData.map((a: any) => a.deal_id).filter((id: any) => id);

        let dealsMap: Record<string, string> = {};
        if (dealIds.length > 0) {
            const { data: dealsData } = await supabase
                .from('deals')
                .select('id, title')
                .in('id', dealIds)
                .eq('organization_id', organizationId);

            if (dealsData) {
                dealsMap = dealsData.reduce((acc: any, deal: any) => {
                    acc[deal.id] = deal.title;
                    return acc;
                }, {});
            }
        }

        const accountIds = activitiesData.map((a: any) => a.account_id).filter((id: any) => id);

        let accountsMap: Record<string, string> = {};
        if (accountIds.length > 0) {
            const { data: accountsData } = await supabase
                .from('accounts')
                .select('id, name')
                .in('id', accountIds)
                .eq('organization_id', organizationId);

            if (accountsData) {
                accountsMap = accountsData.reduce((acc: any, account: any) => {
                    acc[account.id] = account.name;
                    return acc;
                }, {});
            }
        }

        // Clinic tasks belong to a person of the journey; show who, and the
        // assignee's name instead of the raw user id.
        type Row = { lead_id?: string | null; assignedTo?: string | null };
        const rows = activitiesData as Row[];
        const leadIds = Array.from(new Set(rows.map(row => row.lead_id).filter((id): id is string => Boolean(id))));
        const assigneeIds = Array.from(new Set(rows.map(row => row.assignedTo).filter((id): id is string => Boolean(id))));
        const [leadsRes, profilesRes] = await Promise.all([
            leadIds.length
                ? supabase.from('leads').select('id, contact_name, company').in('id', leadIds).eq('organization_id', organizationId)
                : Promise.resolve({ data: [] }),
            assigneeIds.length
                ? supabase.from('profiles').select('id, full_name').in('id', assigneeIds).eq('organization_id', organizationId)
                : Promise.resolve({ data: [] }),
        ]);
        const leadsMap: Record<string, string> = {};
        for (const lead of (leadsRes.data || []) as Array<{ id: string; contact_name: string | null; company: string | null }>) {
            leadsMap[lead.id] = lead.contact_name || lead.company || '';
        }
        const assigneesMap: Record<string, string> = {};
        for (const person of (profilesRes.data || []) as Array<{ id: string; full_name: string | null }>) {
            if (person.full_name) assigneesMap[person.id] = person.full_name;
        }

        return activitiesData.map((item: any) => ({
            ...item,
            leadId: item.lead_id || undefined,
            leadName: leadsMap[item.lead_id] || undefined,
            assigneeName: assigneesMap[item.assignedTo] || undefined,
            dueDate: item.dueDate,
            dueTime: item.dueTime,
            assignedTo: item.assignedTo,
            dealId: item.deal_id,
            customerId: item.account_id,
            dealTitle: dealsMap[item.deal_id] || undefined,
            customerName: accountsMap[item.account_id] || undefined
        })) as Activity[];
    }

    static async getUpcomingTasks(userId: string, organizationId: string) {
        const supabase = createAdminClient();

        const { data, error } = await supabase
            .from('activities')
            .select('*')
            .eq('organization_id', organizationId)
            .neq('status', 'completed')
            .order('dueDate', { ascending: true, nullsFirst: false })
            .limit(10);

        if (error) {
            console.error('[ActivityService] tasks fetch failed');
            return [];
        }

        if (!data) return [];

        return data.map((t: any) => ({
            id: t.id,
            title: t.title,
            dueDate: t.dueDate, // Already camelCase in DB response if quoted col
            priority: t.priority,
            status: t.status // 'pending', 'in_progress' etc
        }));
    }

    /** Pending tasks due on or before a day (YYYY-MM-DD), with the lead's name, for "Fazer agora". */
    static async dueTasks(organizationId: string, day: string, limit = 20): Promise<Array<{ id: string; title: string; leadId: string | null; leadName: string | null; dueDate: string | null; priority: string | null }>> {
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('activities').select('id,title,lead_id,"dueDate",priority')
            .eq('organization_id', organizationId).eq('status', 'pending').lte('dueDate', day)
            .order('dueDate', { ascending: true }).limit(limit);
        if (error) throw new Error('Não foi possível carregar as tarefas.');
        const rows = (data || []) as unknown as { id: string; title: string | null; lead_id: string | null; dueDate: string | null; priority: string | null }[];
        const leadIds = Array.from(new Set(rows.map((row) => row.lead_id).filter(Boolean))) as string[];
        const names = new Map<string, string>();
        if (leadIds.length) {
            const { data: leads } = await supabase.from('leads').select('id,contact_name,company').eq('organization_id', organizationId).in('id', leadIds);
            for (const lead of (leads || []) as { id: string; contact_name: string | null; company: string | null }[]) names.set(lead.id, lead.contact_name?.trim() || lead.company?.trim() || 'Contato');
        }
        return rows.map((row) => ({
            id: row.id, title: row.title?.trim() || 'Tarefa', leadId: row.lead_id, leadName: row.lead_id ? names.get(row.lead_id) ?? null : null,
            dueDate: row.dueDate ? String(row.dueDate).slice(0, 10) : null, priority: row.priority,
        }));
    }

    static async createActivity(userId: string, organizationId: string, activity: Partial<Activity>) {
        const supabase = createAdminClient();

        const dbPayload = {
            title: normalizeCasing(activity.title, 'name'),
            description: activity.description,
            type: activity.type,
            status: activity.status || 'pending',
            priority: activity.priority || 'medium',
            deal_id: activity.dealId || null,
            account_id: activity.customerId || null,
            "dueDate": activity.dueDate,
            "dueTime": activity.dueTime,
            // The form's placeholder "Admin" is not a person: the creator owns the task.
            "assignedTo": activity.assignedTo && activity.assignedTo !== 'Admin' ? activity.assignedTo : userId,
            organization_id: organizationId,
            source: activity.source || 'manual',
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString()
        };

        const { data, error } = await supabase
            .from('activities')
            .insert([dbPayload])
            .select()
            .single();

        if (error) throw new Error('Não foi possível salvar a atividade.');
        return data;
    }

    static async updateActivity(userId: string, id: string, organizationId: string, updates: Partial<Activity>) {
        const supabase = createAdminClient();

        const dbUpdates: any = {
            updated_at: new Date().toISOString()
        };

        if (updates.title !== undefined) dbUpdates.title = normalizeCasing(updates.title, 'name');
        if (updates.description !== undefined) dbUpdates.description = updates.description;
        if (updates.type !== undefined) dbUpdates.type = updates.type;
        if (updates.status !== undefined) dbUpdates.status = updates.status;
        if (updates.priority !== undefined) dbUpdates.priority = updates.priority;
        if (updates.dealId !== undefined) dbUpdates.deal_id = updates.dealId;
        if (updates.customerId !== undefined) dbUpdates.account_id = updates.customerId;
        if (updates.dueDate !== undefined) dbUpdates["dueDate"] = updates.dueDate;
        if (updates.dueTime !== undefined) dbUpdates["dueTime"] = updates.dueTime;
        if (updates.assignedTo !== undefined) dbUpdates["assignedTo"] = updates.assignedTo;
        if (updates.completedAt !== undefined) dbUpdates.completed_at = updates.completedAt;

        const { error } = await supabase
            .from('activities')
            .update(dbUpdates)
            .eq('id', id)
            .eq('organization_id', organizationId);

        if (error) throw new Error('Não foi possível atualizar a atividade.');
        return true;
    }

    static async deleteActivity(userId: string, id: string, organizationId: string) {
        const supabase = createAdminClient();

        const { error } = await supabase
            .from('activities')
            .delete()
            .eq('id', id)
            .eq('organization_id', organizationId);

        if (error) throw new Error('Não foi possível excluir a atividade.');
        return true;
    }

    static async getDealsDropdown(userId: string, organizationId: string) {
        const supabase = createAdminClient();
        const { data, error } = await supabase
            .from('deals')
            .select('id, title, company')
            .eq('organization_id', organizationId)
            .order('title');

        if (error) throw new Error('Não foi possível carregar as atividades.');
        return data || [];
    }

    static async getAccountsDropdown(userId: string, organizationId: string) {
        const supabase = createAdminClient();
        const { data, error } = await supabase
            .from('accounts')
            .select('id, name')
            .eq('organization_id', organizationId)
            .order('name');

        if (error) throw new Error('Não foi possível carregar as atividades.');
        return data || [];
    }
}
