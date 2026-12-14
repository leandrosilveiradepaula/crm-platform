'use client';


import { organizationBrandDefaults } from '@/design-system/domain-visual-defaults';
import { useState, useEffect, useSyncExternalStore } from 'react';

const noSubscribe = () => () => undefined;
import { PipelineSettings } from '@/components/settings/PipelineSettings';
import { OrganizationThemeSettings } from '@/components/settings/OrganizationThemeSettings';
import { OrganizationLogoUpload } from '@/components/settings/OrganizationLogoUpload';
import { ProfileSettings } from '@/components/settings/ProfileSettings';
import { UsersSettings } from '@/components/settings/UsersSettings';
import { SecurityTab } from '@/components/settings/SecurityTab';
import { AuditLogTab } from '@/components/settings/AuditLogTab';
import { VocabularySettings } from '@/components/settings/VocabularySettings';
import { LeadFunnelSettings } from '@/components/settings/LeadFunnelSettings';
import type { StoredLeadFunnelSettings } from '@/config/lead-funnel';
import type { ServiceAgentService, ServiceAgentUnit } from '@/config/service-agent';
import { ChannelSettings } from '@/components/settings/ChannelSettings';
import { SchedulingSettings } from '@/components/settings/SchedulingSettings';
import { PatientSurveySettings } from '@/components/settings/PatientSurveySettings';
import { AgendaAlertSettings } from '@/components/settings/AgendaAlertSettings';
import { InboxSlaSettings } from '@/components/settings/InboxSlaSettings';
import { WorkspaceAppearanceSettings } from '@/components/settings/WorkspaceAppearanceSettings';
import { DEFAULT_WORKSPACE, type Workspace } from '@/config/workspace';
import type { InboxSlaSettings as InboxSlaValue } from '@/config/service-inbox';
import type { SchedulingSettings as SchedulingSettingsValue } from '@/config/scheduling';
import type { ChannelView } from '@/config/channels';
import type { sanitizeVocabularySettings } from '@/config/vocabulary';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Separator } from '@/components/ui/separator';
import { UserRound, Shield, Users, Kanban, Save, Loader2, Building2, Mail, Palette, Database, BookText, MessageCircle, CalendarClock, Smile, BellRing } from 'lucide-react';
import { toast } from 'sonner';
import { useTheme } from 'next-themes';
import { saveOrgSettings } from '@/app/(dashboard)/settings/actions';
import { usePermissions } from '@/hooks/usePermissions';
import { useAuth } from '@/hooks/useAuth';
import type { PipelineStage, OrgSettings } from '@/services/SettingsService';
import { PageHeader } from '@/components/layout/PageHeader';

function BrandingSettings({ initial, care = false }: { initial: OrgSettings; care?: boolean }) {
    const [form, setForm] = useState<OrgSettings>(initial);
    const [saving, setSaving] = useState(false);

    const handleSave = async () => {
        setSaving(true);
        const result = await saveOrgSettings(form);
        setSaving(false);
        if (result.success) toast.success('Identidade visual atualizada!');
        else toast.error('Erro ao salvar: ' + result.error);
    };

    // A clinic picks its colour above (Menu e cor): here only the logo, which saves on upload.
    if (care) {
        return (
            <div className="space-y-3">
                <div className="flex items-center gap-3">
                    <div className="p-2.5 bg-primary/10 rounded-[var(--radius-panel)]"><Palette className="h-5 w-5 text-primary" /></div>
                    <div>
                        <h3 className="text-section-title font-black text-foreground tracking-tight">Logo</h3>
                        <p className="text-metadata-ui text-muted-foreground font-medium">Aparece no menu. Fica salvo assim que você escolhe o arquivo.</p>
                    </div>
                </div>
                <div className="max-w-xl">
                    <OrganizationLogoUpload initialUrl={form.logo_url || null} initialTone={form.logo_tone ?? null} onChange={(logo_url) => setForm((current) => ({ ...current, logo_url: logo_url || undefined }))} />
                </div>
            </div>
        );
    }

    return (
        <div className="space-y-6">
            <div className="flex items-center gap-3 mb-4">
                <div className="p-2.5 bg-primary/10 rounded-[var(--radius-panel)]">
                    <Palette className="h-5 w-5 text-primary" />
                </div>
                <div>
                    <h3 className="text-section-title font-black text-foreground tracking-tight">Identidade Visual</h3>
                    <p className="text-metadata-ui text-muted-foreground font-medium">Customize como sua empresa aparece no CRM e nas Propostas.</p>
                </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-8">
                {/* Logo Upload */}
                <div className="space-y-3">
                    <Label className=" tracking-normal text-metadata-ui font-black text-muted-foreground">Logo da Empresa</Label>
                    <OrganizationLogoUpload initialUrl={form.logo_url || null} initialTone={form.logo_tone ?? null} onChange={(logo_url) => setForm((current) => ({ ...current, logo_url: logo_url || undefined }))} />
                </div>

                {/* Brand Colors */}
                <div className="space-y-3">
                    <Label className=" tracking-normal text-metadata-ui font-black text-muted-foreground">Cores da Marca</Label>
                    <div className="grid grid-cols-2 gap-4">
                        <div className="p-4 bg-muted/20 rounded-[var(--radius-panel)] border border-border">
                            <Label className="text-metadata-ui font-bold text-muted-foreground mb-2 block">Cor Primária</Label>
                            <div className="flex items-center gap-3">
                                <input 
                                    type="color"
                                    aria-label="Selecionar cor primária da marca"
                                    value={form.primary_color || organizationBrandDefaults.primary}
                                    onChange={e => setForm({ ...form, primary_color: e.target.value })}
                                    className="h-8 w-8 rounded cursor-pointer border-none bg-transparent"
                                />
                                <span className="font-mono text-metadata-ui font-bold">{form.primary_color || organizationBrandDefaults.primary}</span>
                            </div>
                        </div>
                        <div className="p-4 bg-muted/20 rounded-[var(--radius-panel)] border border-border">
                            <Label className="text-metadata-ui font-bold text-muted-foreground mb-2 block">Cor Secundária</Label>
                            <div className="flex items-center gap-3">
                                <input 
                                    type="color"
                                    aria-label="Selecionar cor secundária da marca"
                                    value={form.secondary_color || organizationBrandDefaults.secondary}
                                    onChange={e => setForm({ ...form, secondary_color: e.target.value })}
                                    className="h-8 w-8 rounded cursor-pointer border-none bg-transparent"
                                />
                                <span className="font-mono text-metadata-ui font-bold">{form.secondary_color || organizationBrandDefaults.secondary}</span>
                            </div>
                        </div>
                    </div>
                </div>
            </div>

            <Separator className="bg-border/50" />
            
            <OrganizationThemeSettings />

            <div className="flex justify-end pt-4">
                <Button onClick={handleSave} disabled={saving} size="lg">
                    {saving ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Save className="h-4 w-4 mr-2" />}
                    Salvar Identidade
                </Button>
            </div>
        </div>
    );
}

/** Labels of Configurações → Geral: a clinic is not asked for a corporate name or a state registration. */
const GENERAL_LABELS = {
    sales: {
        title: 'Dados da Instituição', help: 'Informações cadastrais e fiscais da organização.',
        name: 'Razão Social / Nome Fantasia', nameAria: 'Razão social ou nome fantasia', namePlaceholder: 'Nome da sua empresa',
        email: 'Email Institucional', emailAria: 'Email institucional', emailPlaceholder: 'suporte@empresa.com',
        cnpjAria: 'CNPJ da empresa', address: 'Endereço Sede',
    },
    care: {
        title: 'Dados da clínica', help: 'Nome, contatos e responsável técnico. O assistente usa o nome da clínica ao se apresentar.',
        name: 'Nome da clínica', nameAria: 'Nome da clínica', namePlaceholder: 'Ex.: Clínica de Psicologia Bem-Estar',
        email: 'E-mail da clínica', emailAria: 'E-mail da clínica', emailPlaceholder: 'contato@suaclinica.com.br',
        cnpjAria: 'CNPJ da clínica', address: 'Endereço da sede',
    },
} as const;

function GeneralSettings({ initial, care = false }: { initial: OrgSettings; care?: boolean }) {
    const text = GENERAL_LABELS[care ? 'care' : 'sales'];
    const { theme, setTheme } = useTheme();
    // True only in the browser: the theme switch waits for it to show the real theme.
    const mounted = useSyncExternalStore(noSubscribe, () => true, () => false);
    const [form, setForm] = useState<OrgSettings>(initial);
    const [saving, setSaving] = useState(false);

    const handleSaveOrg = async () => {
        setSaving(true);
        const result = await saveOrgSettings(form);
        setSaving(false);
        if (result.success) toast.success('Configurações da organização salvas!');
        else toast.error('Erro ao salvar: ' + result.error);
    };

    return (
        <div className="space-y-6">
            <div className="flex items-center gap-3 mb-4">
                <div className="p-2.5 bg-primary/10 rounded-[var(--radius-panel)]">
                    <Building2 className="h-5 w-5 text-primary" />
                </div>
                <div>
                    <h3 className="text-section-title font-black text-foreground tracking-tight">{text.title}</h3>
                    <p className="text-metadata-ui text-muted-foreground font-medium">{text.help}</p>
                </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-2">
                    <Label className="text-muted-foreground text-metadata-ui font-black tracking-normal">{text.name}</Label>
                    <div className="relative group">
                        <Building2 className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground group-focus-within:text-primary transition-colors" />
                        <Input
                            aria-label={text.nameAria}
                            value={form.name}
                            onChange={e => setForm({ ...form, name: e.target.value })}
                            className="pl-10 h-[38px] bg-surface-raised border-border focus:bg-background rounded-[var(--radius-panel)] font-bold text-body-ui"
                            placeholder={text.namePlaceholder}
                        />
                    </div>
                </div>
                <div className="space-y-2">
                    <Label className="text-muted-foreground text-metadata-ui font-black tracking-normal">{text.email}</Label>
                    <div className="relative group">
                        <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground group-focus-within:text-primary transition-colors" />
                        <Input
                            aria-label={text.emailAria}
                            value={form.support_email}
                            onChange={e => setForm({ ...form, support_email: e.target.value })}
                            className="pl-10 h-[38px] bg-surface-raised border-border focus:bg-background rounded-[var(--radius-panel)] font-bold text-body-ui"
                            placeholder={text.emailPlaceholder}
                        />
                    </div>
                </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                <div className="space-y-2">
                    <Label className="text-muted-foreground text-metadata-ui font-black tracking-normal">CNPJ</Label>
                    <Input
                        aria-label={text.cnpjAria}
                            value={form.cnpj || ''}
                        onChange={e => setForm({ ...form, cnpj: e.target.value })}
                        className="h-[38px] bg-surface-raised border-border focus:bg-background rounded-[var(--radius-panel)] font-mono text-body-ui font-bold"
                        placeholder="00.000.000/0000-00"
                    />
                </div>
                {care ? (
                    <div className="space-y-2">
                        <Label htmlFor="org-phone" className="text-muted-foreground text-metadata-ui font-black tracking-normal">Telefone ou WhatsApp da recepção</Label>
                        <Input id="org-phone" type="tel" inputMode="tel"
                            value={form.phone || ''}
                            onChange={e => setForm({ ...form, phone: e.target.value })}
                            className="h-[38px] bg-surface-raised border-border focus:bg-background rounded-[var(--radius-panel)] font-bold text-body-ui"
                            placeholder="(11) 3333-4444"
                        />
                    </div>
                ) : (
                    <div className="space-y-2">
                        <Label className="text-muted-foreground text-metadata-ui font-black tracking-normal">Inscrição Estadual (IE)</Label>
                        <Input
                            aria-label="Inscrição estadual"
                                value={form.ie || ''}
                            onChange={e => setForm({ ...form, ie: e.target.value })}
                            className="h-[38px] bg-surface-raised border-border focus:bg-background rounded-[var(--radius-panel)] font-mono text-body-ui font-bold"
                            placeholder="IE da empresa"
                        />
                    </div>
                )}
            </div>

            {care && (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    <div className="space-y-2">
                        <Label htmlFor="org-technical-lead" className="text-muted-foreground text-metadata-ui font-black tracking-normal">Responsável técnico</Label>
                        <Input id="org-technical-lead"
                            value={form.technical_lead || ''}
                            onChange={e => setForm({ ...form, technical_lead: e.target.value })}
                            className="h-[38px] bg-surface-raised border-border focus:bg-background rounded-[var(--radius-panel)] font-bold text-body-ui"
                            placeholder="Nome do psicólogo responsável"
                        />
                    </div>
                    <div className="space-y-2">
                        <Label htmlFor="org-technical-registry" className="text-muted-foreground text-metadata-ui font-black tracking-normal">Registro no conselho</Label>
                        <Input id="org-technical-registry"
                            value={form.technical_registry || ''}
                            onChange={e => setForm({ ...form, technical_registry: e.target.value })}
                            className="h-[38px] bg-surface-raised border-border focus:bg-background rounded-[var(--radius-panel)] font-bold text-body-ui"
                            placeholder="CRP 06/123456"
                        />
                    </div>
                </div>
            )}

            <Separator className="bg-border/50" />

            <div className="space-y-4">
                <h4 className="text-metadata-ui font-black text-muted-foreground tracking-normal flex items-center gap-2">
                    <span className="w-6 h-[1px] bg-border" />
                    {text.address}
                    <span className="flex-1 h-[1px] bg-border" />
                </h4>

                <div className="grid grid-cols-1 md:grid-cols-6 gap-4">
                    <div className="md:col-span-2 space-y-2">
                        <Label className="text-muted-foreground text-metadata-ui font-black tracking-normal">CEP</Label>
                        <Input
                            aria-label="CEP"
                            value={form.zip || ''}
                            onChange={e => setForm({ ...form, zip: e.target.value })}
                            className="h-[34px] bg-surface-raised border-border focus:bg-background rounded-[var(--radius-panel)] font-bold text-body-ui"
                            placeholder="00000-000"
                        />
                    </div>
                    <div className="md:col-span-3 space-y-2">
                        <Label className="text-muted-foreground text-metadata-ui font-black tracking-normal">Logradouro</Label>
                        <Input
                            aria-label="Logradouro"
                            value={form.street || ''}
                            onChange={e => setForm({ ...form, street: e.target.value })}
                            className="h-[34px] bg-surface-raised border-border focus:bg-background rounded-[var(--radius-panel)] font-bold text-body-ui"
                        />
                    </div>
                    <div className="md:col-span-1 space-y-2">
                        <Label className="text-muted-foreground text-metadata-ui font-black tracking-normal">Nº</Label>
                        <Input
                            aria-label="Número do endereço"
                            value={form.number || ''}
                            onChange={e => setForm({ ...form, number: e.target.value })}
                            className="h-[34px] bg-surface-raised border-border focus:bg-background rounded-[var(--radius-panel)] font-bold text-body-ui"
                        />
                    </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                    <div className="space-y-2">
                        <Label className="text-muted-foreground text-metadata-ui font-black tracking-normal">Bairro</Label>
                        <Input
                            aria-label="Bairro"
                            value={form.neighborhood || ''}
                            onChange={e => setForm({ ...form, neighborhood: e.target.value })}
                            className="h-[34px] bg-surface-raised border-border focus:bg-background rounded-[var(--radius-panel)] font-bold text-body-ui"
                        />
                    </div>
                    <div className="space-y-2">
                        <Label className="text-muted-foreground text-metadata-ui font-black tracking-normal">Cidade</Label>
                        <Input
                            aria-label="Cidade"
                            value={form.city || ''}
                            onChange={e => setForm({ ...form, city: e.target.value })}
                            className="h-[34px] bg-surface-raised border-border focus:bg-background rounded-[var(--radius-panel)] font-bold text-body-ui"
                        />
                    </div>
                    <div className="space-y-2">
                        <Label className="text-muted-foreground text-metadata-ui font-black tracking-normal">UF</Label>
                        <Input
                            aria-label="Estado (UF)"
                            value={form.state || ''}
                            onChange={e => setForm({ ...form, state: e.target.value })}
                            className="h-[34px] bg-surface-raised border-border focus:bg-background rounded-[var(--radius-panel)] font-bold text-body-ui"
                            maxLength={2}
                        />
                    </div>
                </div>
            </div>

            <div className="flex justify-end pt-4">
                <Button onClick={handleSaveOrg} disabled={saving} size="lg">
                    {saving ? <Loader2 className="h-4 w-4 mr-2 animate-spin" /> : <Save className="h-4 w-4 mr-2" />}
                    Salvar Alterações
                </Button>
            </div>

            <Separator className="bg-border/50" />

            {/* Application Preferences */}
            <div className="space-y-4">
                <div className="flex items-center gap-3">
                    <div className="p-2 bg-muted rounded-[var(--radius-control)] border border-border">
                        <Palette className="h-4 w-4 text-muted-foreground" />
                    </div>
                    <h3 className="text-body-ui font-black text-foreground">Preferências da Aplicação</h3>
                </div>
                <div className="flex items-center justify-between p-4 bg-muted/10 rounded-[var(--radius-panel)] border border-border">
                    <div className="space-y-0.5">
                        <Label className="text-body-ui text-foreground font-bold">Modo Escuro / Claro</Label>
                        <p className="text-metadata-ui text-muted-foreground font-medium tracking-normal">Alternar tema da interface pessoal</p>
                    </div>
                    <Switch
                        aria-label="Alternar modo escuro"
                        checked={mounted && theme === 'dark'}
                        onCheckedChange={(checked) => setTheme(checked ? 'dark' : 'light')}
                        disabled={!mounted}
                        className="data-[state=checked]:bg-primary"
                    />
                </div>
            </div>
        </div>
    );
}

/** "profile" (your own data) is opened from the account menu, not from this list. */
const SETTINGS_TABS = ['general', 'branding', 'vocabulary', 'profile', 'pipeline', 'channels', 'scheduling', 'alerts', 'survey', 'users', 'security', 'audit'];

export function SettingsClientPage({ initialOrgSettings, initialStages, initialVocabulary, initialLeadFunnel, initialWhatsApp = null, initialScheduling = null, initialSla = null, initialTab = null, initialArea = null, initialWorkspace = DEFAULT_WORKSPACE, legacyKnowledge = null }: { initialOrgSettings: OrgSettings; initialStages: PipelineStage[]; initialVocabulary: ReturnType<typeof sanitizeVocabularySettings>; initialLeadFunnel: StoredLeadFunnelSettings; initialWhatsApp?: ChannelView | null; initialScheduling?: SchedulingSettingsValue | null; initialSla?: InboxSlaValue | null; initialTab?: string | null; initialArea?: string | null; initialWorkspace?: Workspace; legacyKnowledge?: { services: ServiceAgentService[]; units: ServiceAgentUnit[] } | null }) {
    const { can } = usePermissions();
    const care = initialWorkspace.layout === 'care';

    return (
        <div className="space-y-6 pb-10 animate-in fade-in duration-500">
            <PageHeader 
                title="Configurações" 
                description="Gestão organizacional, segurança e personalização." 
            />

            <Tabs defaultValue={initialTab && SETTINGS_TABS.includes(initialTab) && !(care && initialTab === 'vocabulary') ? initialTab : 'general'} className="w-full">
                <TabsList layout="workspace" aria-label="Seções de configurações" className="mb-3">
                    <TabsTrigger value="general">
                        <Building2 className="h-4 w-4" /> Geral
                    </TabsTrigger>
                    <TabsTrigger value="branding">
                        <Palette className="h-4 w-4" /> Identidade
                    </TabsTrigger>
                    {/* The vocabulary names what a business sells (products, licences, proposals): not for a clinic. */}
                    {!care && (
                        <TabsTrigger value="vocabulary">
                            <BookText className="h-4 w-4" /> Vocabulário
                        </TabsTrigger>
                    )}
                    {!care && (
                        <TabsTrigger value="profile">
                            <UserRound className="h-4 w-4" /> Perfil
                        </TabsTrigger>
                    )}
                    <TabsTrigger value="pipeline">
                        <Kanban className="h-4 w-4" /> {care ? 'Jornada' : 'Funil'}
                    </TabsTrigger>
                    <TabsTrigger value="channels">
                        <MessageCircle className="h-4 w-4" /> Canais
                    </TabsTrigger>
                    <TabsTrigger value="scheduling">
                        <CalendarClock className="h-4 w-4" /> Agenda
                    </TabsTrigger>
                    <TabsTrigger value="alerts">
                        <BellRing className="h-4 w-4" /> Alertas
                    </TabsTrigger>
                    {initialWorkspace.layout === 'care' && (
                        <TabsTrigger value="survey">
                            <Smile className="h-4 w-4" /> Pesquisa
                        </TabsTrigger>
                    )}
                    <TabsTrigger value="users">
                        <Users className="h-4 w-4" /> Equipe
                    </TabsTrigger>
                    <TabsTrigger value="security">
                        <Shield className="h-4 w-4" /> Segurança
                    </TabsTrigger>
                    <TabsTrigger value="audit">
                        <Database className="h-4 w-4" /> Auditoria
                    </TabsTrigger>
                </TabsList>

                <div className="min-h-[600px] rounded-[var(--radius-panel)] border border-border bg-card p-4 shadow-[var(--shadow-card)]">
                    <TabsContent value="general" className="mt-0 outline-none"><GeneralSettings initial={initialOrgSettings} care={initialWorkspace.layout === 'care'} /></TabsContent>
                    <TabsContent value="branding" className="mt-0 outline-none space-y-8"><WorkspaceAppearanceSettings initial={initialWorkspace} canManage={can('settings:manage_organization')} /><BrandingSettings initial={initialOrgSettings} care={care} /></TabsContent>
                    {!care && <TabsContent value="vocabulary" className="mt-0 outline-none"><VocabularySettings initial={initialVocabulary} /></TabsContent>}
                    <TabsContent value="profile" className="mt-0 outline-none"><ProfileSettings /></TabsContent>
                    <TabsContent value="pipeline" className="mt-0 outline-none space-y-8"><LeadFunnelSettings initial={initialLeadFunnel} />{/* Sales deal stages; the care layout has no sales pipeline. */}{initialWorkspace.layout !== 'care' && <PipelineSettings />}</TabsContent>
                    <TabsContent value="channels" className="mt-0 outline-none"><ChannelSettings initialWhatsApp={initialWhatsApp} canManage={can('integrations:manage')}><InboxSlaSettings initial={initialSla} canManage={can('settings:manage_organization')} /></ChannelSettings></TabsContent>
                    <TabsContent value="scheduling" className="mt-0 space-y-6 outline-none">
                        <SchedulingSettings initial={initialScheduling} canManage={can('settings:manage_organization')} legacy={legacyKnowledge} initialArea={initialArea} />
                    </TabsContent>
                    <TabsContent value="alerts" className="mt-0 outline-none"><AgendaAlertSettings canManage={can('settings:manage_organization')} /></TabsContent>
                    {initialWorkspace.layout === 'care' && <TabsContent value="survey" className="mt-0 outline-none"><PatientSurveySettings canManage={can('settings:manage_organization')} /></TabsContent>}
                    <TabsContent value="users" className="mt-0 outline-none"><UsersSettings /></TabsContent>
                    <TabsContent value="security" className="mt-0 outline-none"><SecurityTab /></TabsContent>
                    <TabsContent value="audit" className="mt-0 outline-none"><AuditLogTab /></TabsContent>
                </div>
            </Tabs>
        </div>
    );
}

