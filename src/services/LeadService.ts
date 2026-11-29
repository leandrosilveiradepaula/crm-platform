import { createAdminClient } from '@/lib/supabase/admin';
import { Lead, LeadTask } from '@/types/lead';
import { normalizeCasing, normalizeTaxId, normalizePhone, normalizeZip } from '@/lib/string-utils';

export class LeadService {
    static async getLeads(userId: string, organizationId: string) {
        const supabase = createAdminClient();
        const { data, error } = await supabase
            .from('leads')
            .select('*')
            .eq('organization_id', organizationId)
            .order('created_at', { ascending: false });

        if (error) throw new Error('Não foi possível carregar os leads.');
        return data as Lead[];
    }

    static async createLead(userId: string, organizationId: string, lead: Partial<Lead>) {
        const supabase = createAdminClient();
        const normalizedLead = {
            ...lead,
            company: normalizeCasing(lead.company, 'name'),
            contact_name: normalizeCasing(lead.contact_name, 'name'),
            cnpj: normalizeTaxId(lead.cnpj),
            phone: normalizePhone(lead.phone),
            street: normalizeCasing(lead.street, 'address'),
            neighborhood: normalizeCasing(lead.neighborhood, 'address'),
            city: normalizeCasing(lead.city, 'address'),
            state: normalizeCasing(lead.state, 'address'),
            zip: normalizeZip(lead.zip),
            interest: normalizeCasing(lead.interest, 'name'),
            organization_id: organizationId
        };
        const { data, error } = await supabase
            .from('leads')
            .insert([normalizedLead])
            .select()
            .single();

        if (error) throw new Error('Não foi possível salvar o lead.');
        return data;
    }

    static async updateLead(userId: string, id: string, organizationId: string, updates: Partial<Lead>) {
        const supabase = createAdminClient();
        // Tenant and identity columns never come from the caller.
        const { id: _id, organization_id: _org, created_at: _created, ...rest } = updates;
        void _id; void _org; void _created;
        const normalizedUpdates: Partial<Lead> = { ...rest };
        if (updates.company) normalizedUpdates.company = normalizeCasing(updates.company, 'name');
        if (updates.contact_name) normalizedUpdates.contact_name = normalizeCasing(updates.contact_name, 'name');
        if (updates.cnpj) normalizedUpdates.cnpj = normalizeTaxId(updates.cnpj);
        if (updates.phone) normalizedUpdates.phone = normalizePhone(updates.phone);
        if (updates.street) normalizedUpdates.street = normalizeCasing(updates.street, 'address');
        if (updates.neighborhood) normalizedUpdates.neighborhood = normalizeCasing(updates.neighborhood, 'address');
        if (updates.city) normalizedUpdates.city = normalizeCasing(updates.city, 'address');
        if (updates.state) normalizedUpdates.state = normalizeCasing(updates.state, 'address');
        if (updates.zip) normalizedUpdates.zip = normalizeZip(updates.zip);
        if (updates.interest) normalizedUpdates.interest = normalizeCasing(updates.interest, 'name');

        const { error } = await supabase
            .from('leads')
            .update(normalizedUpdates)
            .eq('id', id)
            .eq('organization_id', organizationId);
        if (error) throw new Error('Não foi possível atualizar o lead.');
        return true;
    }

    static async deleteLead(userId: string, id: string, organizationId: string) {
        const supabase = createAdminClient();
        const { error } = await supabase
            .from('leads')
            .delete()
            .eq('id', id)
            .eq('organization_id', organizationId);
        if (error) throw new Error('Não foi possível excluir o lead.');
        return true;
    }

    // ── Lead tasks (activities with lead_id) ────────────────────────────────

    /** Throws unless the lead belongs to the organization. */
    private static async assertLeadInOrganization(organizationId: string, leadId: string) {
        const supabase = createAdminClient();
        const { data, error } = await supabase
            .from('leads').select('id').eq('id', leadId).eq('organization_id', organizationId).maybeSingle();
        if (error || !data) throw new Error('Lead não encontrado.');
    }

    static async getLeadTasks(organizationId: string, leadId: string): Promise<LeadTask[]> {
        await LeadService.assertLeadInOrganization(organizationId, leadId);
        const supabase = createAdminClient();
        const { data, error } = await supabase
            .from('activities')
            .select('id,title,status,"dueDate",created_at')
            .eq('organization_id', organizationId)
            .eq('lead_id', leadId)
            .order('created_at', { ascending: false })
            .limit(100);
        if (error) throw new Error('Não foi possível carregar as tarefas do lead.');
        return (data || []).map((row: { id: string; title: string; status: LeadTask['status']; dueDate: string | null; created_at: string }) => ({
            id: row.id, title: row.title, status: row.status, dueDate: row.dueDate, createdAt: row.created_at,
        }));
    }

    static async createLeadTask(userId: string, organizationId: string, leadId: string, title: string, dueDate: string | null) {
        await LeadService.assertLeadInOrganization(organizationId, leadId);
        const supabase = createAdminClient();
        const now = new Date().toISOString();
        const { error } = await supabase.from('activities').insert([{
            title, type: 'task', status: 'pending', priority: 'medium',
            "dueDate": dueDate, "assignedTo": userId, lead_id: leadId,
            organization_id: organizationId, source: 'lead', created_at: now, updated_at: now,
        }]);
        if (error) throw new Error('Não foi possível criar a tarefa.');
        return true;
    }

    static async setLeadTaskDone(organizationId: string, leadId: string, taskId: string, done: boolean) {
        await LeadService.assertLeadInOrganization(organizationId, leadId);
        const supabase = createAdminClient();
        const { error } = await supabase.from('activities')
            .update({ status: done ? 'completed' : 'pending', updated_at: new Date().toISOString() })
            .eq('id', taskId).eq('lead_id', leadId).eq('organization_id', organizationId);
        if (error) throw new Error('Não foi possível atualizar a tarefa.');
        return true;
    }

    static async convertLeadToDeal(userId: string, organizationId: string, leadId: string, conversionData: Partial<Lead>) {
        const supabase = createAdminClient();

        // 1. Update Lead Status
        const { error: leadError } = await supabase
            .from('leads')
            .update({ ...conversionData, status: 'Convertido' })
            .eq('id', leadId)
            .eq('organization_id', organizationId);

        if (leadError) throw new Error('Não foi possível converter o lead.');

        // 2. Create Account
        const accountData = {
            organization_id: organizationId,
            name: normalizeCasing(conversionData.company, 'name'),
            cnpj: normalizeTaxId(conversionData.cnpj),
            ie: conversionData.ie,
            zip: normalizeZip(conversionData.zip),
            street: normalizeCasing(conversionData.street, 'address'),
            number: conversionData.number,
            complement: conversionData.complement,
            neighborhood: normalizeCasing(conversionData.neighborhood, 'address'),
            city: normalizeCasing(conversionData.city, 'address'),
            state: normalizeCasing(conversionData.state, 'address'),
            industry: normalizeCasing(conversionData.interest, 'name') || 'Novos Negócios',
            status: 'Ativo'
        };

        const { data: newAccount, error: accError } = await supabase
            .from('accounts')
            .insert([accountData])
            .select()
            .single();

        if (accError) throw new Error('Não foi possível converter o lead.');

        // 3. Create Contact for Account
        const contactData = {
            organization_id: organizationId,
            account_id: newAccount.id,
            name: normalizeCasing(conversionData.contact_name, 'name'),
            email: conversionData.email,
            mobile_phone: normalizePhone(conversionData.phone),
            role: 'Contato Comercial',
            is_primary: true
        };

        const { error: contactError } = await supabase.from('account_contacts').insert([contactData]);
        if (contactError) console.error('[LeadService] contact creation failed');

        // 4. Create Deal
        const dealData = {
            organization_id: organizationId,
            title: `Oportunidade: ${conversionData.interest || 'Novos Produtos'}`,
            account_id: newAccount.id,
            status: 'qualification',
            value: 10000,
            probability: 30,
            close_date: new Date(Date.now() + 30 * 24 * 60 * 60 * 1000).toISOString(),
            owner_id: userId
        };

        const { error: dealError } = await supabase.from('deals').insert([dealData]);
        if (dealError) throw new Error('Não foi possível converter o lead.');

        return { success: true };
    }
}
