import { createAdminClient } from '@/lib/supabase/admin';
import { WORKSPACE_SETTINGS_KEY, sanitizeWorkspaceSettings, type StoredWorkspaceSettings } from '../config/workspace';
import { defaultVocabularyPresetFor, sanitizeVocabularySettings, type VocabularySettings } from '../config/vocabulary';
import { sanitizeLeadFunnelSettings, type LeadFunnelSettings, type StoredLeadFunnelSettings } from '../config/lead-funnel';
import { SERVICE_AGENT_SETTINGS_KEY, sanitizeServiceAgentSettings, type ServiceAgentSettings } from '../config/service-agent';
import { SCHEDULING_SETTINGS_KEY, sanitizeSchedulingSettings } from '../config/scheduling';
import { withAgendaKnowledge } from '../config/clinic-knowledge';
import { SERVICE_FLOWS_SETTINGS_KEY, sanitizeServiceFlowsSettings, type ServiceFlowsSettings } from '../config/service-flows';

export interface PipelineStage {
    id: string;
    name: string;
    color: string;
    order_index: number;
}

const DEFAULT_STAGES: PipelineStage[] = [
    { id: '1', name: 'Lead', color: '#3b82f6', order_index: 0 },
    { id: '2', name: 'Qualificação', color: '#eab308', order_index: 1 },
    { id: '3', name: 'Proposta', color: '#8b5cf6', order_index: 2 },
    { id: '4', name: 'Negociação', color: '#f97316', order_index: 3 },
    { id: '5', name: 'Fechado Ganho', color: '#10b981', order_index: 4 },
];

export interface OrgSettings {
    name: string;
    support_email: string;
    cnpj?: string;
    ie?: string;
    /** Phone or WhatsApp of the front desk (care workspace). */
    phone?: string;
    /** Technical lead of a clinic and their council registration (e.g. CRP 06/123456). */
    technical_lead?: string;
    technical_registry?: string;
    street?: string;
    number?: string;
    complement?: string;
    neighborhood?: string;
    city?: string;
    state?: string;
    zip?: string;
    logo_url?: string;
    /** Whether the logo is light (shown straight on the dark menu) or dark (on a white plate). */
    logo_tone?: 'light' | 'dark';
    primary_color?: string;
    secondary_color?: string;
}

export class SettingsService {
    static async getOrgSettings(organizationId: string): Promise<OrgSettings> {
        const supabase = createAdminClient();
        const { data, error } = await supabase
            .from('app_settings')
            .select('value')
            .eq('key', 'organization')
            .eq('organization_id', organizationId)
            .maybeSingle();

        if (error || !data) return { name: '', support_email: '' };
        return data.value as OrgSettings;
    }

    static async saveOrgSettings(organizationId: string, settings: OrgSettings) {
        const supabase = createAdminClient();
        const { error } = await supabase
            .from('app_settings')
            .upsert({
                key: 'organization',
                value: settings,
                organization_id: organizationId,
                updated_at: new Date().toISOString()
            }, { onConflict: 'organization_id,key' });

        if (error) return { success: false, error: 'Não foi possível salvar as configurações da organização.' };
        return { success: true };
    }

    /** Business vocabulary (preset + overrides), sanitized; never throws. */
    static async getVocabularySettings(organizationId: string): Promise<ReturnType<typeof sanitizeVocabularySettings>> {
        const supabase = createAdminClient();
        const { data, error } = await supabase
            .from('app_settings')
            .select('value')
            .eq('key', 'vocabulary')
            .eq('organization_id', organizationId)
            .maybeSingle();
        if (!error && data) return sanitizeVocabularySettings(data.value);
        // Never chosen: a health-care funnel starts with the clinic's words,
        // as the shell layout does (see defaultLayoutFor).
        const funnel = await SettingsService.getLeadFunnelSettings(organizationId).catch(() => null);
        return sanitizeVocabularySettings({ preset: defaultVocabularyPresetFor(funnel?.preset) });
    }

    static async saveVocabularySettings(organizationId: string, settings: VocabularySettings) {
        const supabase = createAdminClient();
        const value = sanitizeVocabularySettings(settings);
        const { error } = await supabase
            .from('app_settings')
            .upsert({
                key: 'vocabulary',
                value,
                organization_id: organizationId,
                updated_at: new Date().toISOString()
            }, { onConflict: 'organization_id,key' });

        if (error) return { success: false, error: 'Não foi possível salvar o vocabulário da organização.' };
        return { success: true, value };
    }

    /** Lead funnel (Kanban columns of Leads), sanitized; never throws. */
    static async getLeadFunnelSettings(organizationId: string): Promise<StoredLeadFunnelSettings> {
        const supabase = createAdminClient();
        const { data, error } = await supabase
            .from('app_settings')
            .select('value')
            .eq('key', 'lead_funnel')
            .eq('organization_id', organizationId)
            .maybeSingle();

        return sanitizeLeadFunnelSettings(error || !data ? null : data.value);
    }

    /** Shell layout and brand color, sanitized; never throws. */
    static async getWorkspaceSettings(organizationId: string): Promise<StoredWorkspaceSettings> {
        const supabase = createAdminClient();
        const { data, error } = await supabase
            .from('app_settings')
            .select('value')
            .eq('key', WORKSPACE_SETTINGS_KEY)
            .eq('organization_id', organizationId)
            .maybeSingle();
        return sanitizeWorkspaceSettings(error || !data ? null : data.value);
    }

    static async saveWorkspaceSettings(organizationId: string, settings: unknown) {
        const supabase = createAdminClient();
        // Fields the caller did not send keep their stored value.
        const value = { ...(await SettingsService.getWorkspaceSettings(organizationId)), ...sanitizeWorkspaceSettings(settings) };
        const { error } = await supabase
            .from('app_settings')
            .upsert({
                key: WORKSPACE_SETTINGS_KEY,
                value,
                organization_id: organizationId,
                updated_at: new Date().toISOString()
            }, { onConflict: 'organization_id,key' });
        if (error) return { success: false as const, error: 'Não foi possível salvar a aparência do sistema.' };
        return { success: true as const, value };
    }

    /** Virtual assistant configuration; health rules default on for health-care funnels. */
    /**
     * The assistant's configuration, with the services and units of
     * Configurações → Agenda (the one place they are edited).
     */
    static async getServiceAgentSettings(organizationId: string, healthModeDefault = false): Promise<ServiceAgentSettings> {
        const supabase = createAdminClient();
        const { data, error } = await supabase
            .from('app_settings')
            .select('key, value')
            .in('key', [SERVICE_AGENT_SETTINGS_KEY, SCHEDULING_SETTINGS_KEY])
            .eq('organization_id', organizationId);
        const rows = error || !data ? [] : data as { key: string; value: unknown }[];
        const agent = sanitizeServiceAgentSettings(rows.find((row) => row.key === SERVICE_AGENT_SETTINGS_KEY)?.value ?? null, healthModeDefault);
        const scheduling = rows.find((row) => row.key === SCHEDULING_SETTINGS_KEY);
        return scheduling ? withAgendaKnowledge(agent, sanitizeSchedulingSettings(scheduling.value)) : agent;
    }

    /** The assistant's configuration exactly as saved, without the agenda's services and units. */
    static async getStoredServiceAgentSettings(organizationId: string): Promise<ServiceAgentSettings> {
        const supabase = createAdminClient();
        const { data, error } = await supabase
            .from('app_settings')
            .select('value')
            .eq('key', SERVICE_AGENT_SETTINGS_KEY)
            .eq('organization_id', organizationId)
            .maybeSingle();
        return sanitizeServiceAgentSettings(error || !data ? null : data.value);
    }

    /** Fluxos de atendimento; the ready-made flows (turned off) until the organization saves its own. */
    static async getServiceFlowsSettings(organizationId: string): Promise<ServiceFlowsSettings> {
        const supabase = createAdminClient();
        const { data, error } = await supabase
            .from('app_settings')
            .select('value')
            .eq('key', SERVICE_FLOWS_SETTINGS_KEY)
            .eq('organization_id', organizationId)
            .maybeSingle();
        return sanitizeServiceFlowsSettings(error || !data ? null : data.value);
    }

    static async saveServiceFlowsSettings(organizationId: string, settings: unknown) {
        const supabase = createAdminClient();
        const value = sanitizeServiceFlowsSettings(settings);
        const { error } = await supabase
            .from('app_settings')
            .upsert({
                key: SERVICE_FLOWS_SETTINGS_KEY,
                value,
                organization_id: organizationId,
                updated_at: new Date().toISOString()
            }, { onConflict: 'organization_id,key' });

        if (error) return { success: false as const, error: 'Não foi possível salvar os fluxos.' };
        return { success: true as const, value };
    }

    /**
     * Saves the assistant's own settings. Services and units are edited in
     * Configurações → Agenda, so the ones already stored here are kept as they are.
     */
    static async saveServiceAgentSettings(organizationId: string, settings: unknown) {
        const supabase = createAdminClient();
        const stored = await SettingsService.getStoredServiceAgentSettings(organizationId);
        const value = { ...sanitizeServiceAgentSettings(settings), services: stored.services, units: stored.units, insurance: stored.insurance };
        const { error } = await supabase
            .from('app_settings')
            .upsert({
                key: SERVICE_AGENT_SETTINGS_KEY,
                value,
                organization_id: organizationId,
                updated_at: new Date().toISOString()
            }, { onConflict: 'organization_id,key' });

        if (error) return { success: false as const, error: 'Não foi possível salvar o assistente virtual.' };
        return { success: true as const, value };
    }

    /**
     * Health plans moved to Configurações → Agenda → Planos de saúde: once the
     * agenda is saved with them, those names leave the old list kept in the
     * assistant, so a plan removed there later does not come back.
     */
    static async clearAssistantInsurance(organizationId: string, planNames: readonly string[]) {
        const fold = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase();
        const saved = new Set(planNames.map(fold));
        const stored = await SettingsService.getStoredServiceAgentSettings(organizationId);
        const insurance = stored.insurance.filter((name) => !saved.has(fold(name)));
        if (insurance.length === stored.insurance.length) return;
        const supabase = createAdminClient();
        await supabase
            .from('app_settings')
            .update({ value: { ...stored, insurance }, updated_at: new Date().toISOString() })
            .eq('key', SERVICE_AGENT_SETTINGS_KEY)
            .eq('organization_id', organizationId);
    }

    static async saveLeadFunnelSettings(organizationId: string, settings: LeadFunnelSettings) {
        const supabase = createAdminClient();
        const value = sanitizeLeadFunnelSettings(settings);
        const { error } = await supabase
            .from('app_settings')
            .upsert({
                key: 'lead_funnel',
                value,
                organization_id: organizationId,
                updated_at: new Date().toISOString()
            }, { onConflict: 'organization_id,key' });

        if (error) return { success: false, error: 'Não foi possível salvar o funil de leads.' };
        return { success: true, value };
    }

    static async getPipelineStages(organizationId: string): Promise<PipelineStage[]> {
        const supabase = createAdminClient();
        const { data, error } = await supabase
            .from('pipeline_stages')
            .select('*')
            .eq('organization_id', organizationId)
            .order('order_index');

        if (error || !data || data.length === 0) return DEFAULT_STAGES;
        return data as PipelineStage[];
    }

    static async savePipelineStages(organizationId: string, stages: PipelineStage[]) {
        const supabase = createAdminClient();

        // 1. Encontrar estágios atuais para saber quais deletar
        const { data: existingData } = await supabase
            .from('pipeline_stages')
            .select('id')
            .eq('organization_id', organizationId);

        const existingIds = (existingData || []).map(r => r.id);
        const currentIds = stages.map(s => s.id);
        if (new Set(currentIds).size !== currentIds.length) {
            return { success: false, error: 'Duplicated pipeline stage ID' };
        }
        // service_role bypasses RLS, so an incoming ID must NOT reference
        // an existing stage from another tenant (upsert would overwrite it).
        if (currentIds.length > 0) {
            const { data: collisions, error: collisionError } = await supabase
                .from('pipeline_stages').select('id,organization_id').in('id', currentIds);
            if (collisionError || (collisions || []).some(stage =>
                stage.organization_id !== organizationId)) {
                return { success: false, error: 'Invalid pipeline stage ownership' };
            }
        }
        const toDeleteIds = existingIds.filter(id => !currentIds.includes(id));

        // 2. Tentar deletar os que foram removidos
        if (toDeleteIds.length > 0) {
            const { error: deleteError } = await supabase
                .from('pipeline_stages')
                .delete()
                .in('id', toDeleteIds)
                .eq('organization_id', organizationId);
            
            if (deleteError) {
                return { 
                    success: false, 
                    error: 'Não foi possível remover algumas etapas pois elas já possuem negócios vinculados.'
                };
            }
        }

        // 3. Fazer o UPSERT dos estágios que ficaram
        const toUpsert = stages.map((s, idx) => ({
            id: s.id, // O ID deve ser mantido se já existir ou criado se for UUID novo
            name: s.name,
            color: s.color,
            order_index: idx,
            organization_id: organizationId
        }));

        const { error: upsertError } = await supabase.from('pipeline_stages').upsert(toUpsert);
        
        if (upsertError) return { success: false, error: 'Não foi possível salvar as etapas do pipeline.' };
        return { success: true };
    }
}
