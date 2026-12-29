'use client';


import { organizationBrandDefaults } from '@/design-system/domain-visual-defaults';
import { useState, useEffect, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';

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
import { AlertCenterSettings } from '@/components/settings/AlertCenterSettings';
import { AlertRulesSettings } from '@/components/settings/AlertRulesSettings';
import { InboxSlaSettings } from '@/components/settings/InboxSlaSettings';
import { WorkspaceAppearanceSettings } from '@/components/settings/WorkspaceAppearanceSettings';
import { DEFAULT_WORKSPACE, type Workspace } from '@/config/workspace';
import { CARE_SETTINGS_GROUPS, careSettingsEntryFor, careSettingsHref, visibleCareSettingsEntries, type CareSettingsEntry } from '@/config/settings-sections';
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
import { UserRound, Shield, Users, Kanban, Save, Loader2, Building2, Mail, Palette, Database, BookText, MessageCircle, CalendarClock, Smile, BellRing, ArrowUpRight } from 'lucide-react';
import { cn } from '@/lib/utils';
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

function CommercialSettingsPage({ initialOrgSettings, initialStages, initialVocabulary, initialLeadFunnel, initialWhatsApp = null, initialScheduling = null, initialSla = null, initialTab = null, initialArea = null, initialWorkspace = DEFAULT_WORKSPACE, legacyKnowledge = null }: { initialOrgSettings: OrgSettings; initialStages: PipelineStage[]; initialVocabulary: ReturnType<typeof sanitizeVocabularySettings>; initialLeadFunnel: StoredLeadFunnelSettings; initialWhatsApp?: ChannelView | null; initialScheduling?: SchedulingSettingsValue | null; initialSla?: InboxSlaValue | null; initialTab?: string | null; initialArea?: string | null; initialWorkspace?: Workspace; legacyKnowledge?: { services: ServiceAgentService[]; units: ServiceAgentUnit[] } | null }) {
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
                    <TabsContent value="alerts" className="mt-0 outline-none"><div className="space-y-5"><AlertCenterSettings canManage={can('settings:manage_organization')} /><AlertRulesSettings canManage={can('settings:manage_organization')} /><AgendaAlertSettings canManage={can('settings:manage_organization')} /></div></TabsContent>
                    {initialWorkspace.layout === 'care' && <TabsContent value="survey" className="mt-0 outline-none"><PatientSurveySettings canManage={can('settings:manage_organization')} /></TabsContent>}
                    <TabsContent value="users" className="mt-0 outline-none"><UsersSettings /></TabsContent>
                    <TabsContent value="security" className="mt-0 outline-none"><SecurityTab /></TabsContent>
                    <TabsContent value="audit" className="mt-0 outline-none"><AuditLogTab /></TabsContent>
                </div>
            </Tabs>
        </div>
    );
}

type SettingsPageProps = Parameters<typeof CommercialSettingsPage>[0];

const selectClass = 'focus-ring h-10 w-full rounded-[var(--radius-control)] border border-border bg-background px-3 ds-type-body text-foreground';

/**
 * Settings of the service layout: one list grouped by subject (Clínica, Equipe,
 * Atendimento, Financeiro, Assistente e canais, Prontuário e segurança). The
 * content of each entry is the same component the old tabs held; the agenda
 * stays mounted once opened so unsaved edits survive moving between entries.
 */
function CareSettingsPage(props: SettingsPageProps) {
    const { initialOrgSettings, initialLeadFunnel, initialWhatsApp = null, initialScheduling = null, initialSla = null, initialTab = null, initialArea = null, initialWorkspace = DEFAULT_WORKSPACE, legacyKnowledge = null } = props;
    const { can } = usePermissions();
    const { profile } = useAuth();
    const router = useRouter();
    const entries = visibleCareSettingsEntries(profile?.role);
    const fromAddress = careSettingsEntryFor(initialTab, initialArea) ?? careSettingsEntryFor('general', null)!;
    const [activeId, setActiveId] = useState(fromAddress.id);
    const [schedulingArea, setSchedulingArea] = useState(fromAddress.area ?? 'official');
    const [schedulingOpened, setSchedulingOpened] = useState(fromAddress.tab === 'scheduling');

    const choose = (entry: CareSettingsEntry) => {
        if (entry.href) { router.push(entry.href); return; }
        setActiveId(entry.id);
        if (entry.tab === 'scheduling') { setSchedulingArea(entry.area ?? 'official'); setSchedulingOpened(true); }
        window.history.replaceState(null, '', careSettingsHref(entry));
    };

    // An address opened from elsewhere in the app (a "Configurar" link) moves the list to its entry.
    useEffect(() => {
        const entry = careSettingsEntryFor(initialTab, initialArea);
        if (!entry) return;
        setActiveId(entry.id);
        if (entry.tab === 'scheduling') { setSchedulingArea(entry.area ?? 'official'); setSchedulingOpened(true); }
    }, [initialTab, initialArea]);

    const known = entries.find((entry) => entry.id === activeId) ?? (fromAddress.unlisted && fromAddress.id === activeId ? fromAddress : null);
    const active = known ?? entries.find((entry) => !entry.href) ?? fromAddress;
    const tab = active.tab;

    return (
        <div className="space-y-6 pb-10 animate-in fade-in duration-500">
            <PageHeader title="Configurações" description="Gestão da clínica, da equipe, do atendimento e da segurança." />

            <div className="grid grid-cols-[minmax(0,1fr)] gap-4 lg:grid-cols-[15rem_minmax(0,1fr)]">
                <div className="min-w-0 lg:sticky lg:top-2 lg:self-start">
                    <select aria-label="Seção de configurações" className={cn(selectClass, 'lg:hidden')} value={active.id}
                        onChange={(event) => { const entry = entries.find((item) => item.id === event.target.value); if (entry) choose(entry); }}>
                        {CARE_SETTINGS_GROUPS.map((group) => (
                            <optgroup key={group.id} label={group.label}>
                                {entries.filter((entry) => entry.group === group.id).map((entry) => <option key={entry.id} value={entry.id}>{entry.label}{entry.href ? ' (abre outra tela)' : ''}</option>)}
                            </optgroup>
                        ))}
                    </select>
                    <nav aria-label="Seções de configurações" className="hidden space-y-4 lg:block">
                        {CARE_SETTINGS_GROUPS.map((group) => {
                            const items = entries.filter((entry) => entry.group === group.id);
                            if (!items.length) return null;
                            return (
                                <div key={group.id}>
                                    <p className="px-3 pb-1 ds-type-label font-semibold uppercase text-muted-foreground">{group.label}</p>
                                    <ul className="space-y-0.5">
                                        {items.map((entry) => {
                                            const current = entry.id === active.id;
                                            const classes = cn('focus-ring flex w-full items-center justify-between gap-2 rounded-[var(--radius-control)] px-3 py-2 text-left ds-type-body transition-colors',
                                                current ? 'bg-primary/10 font-semibold text-foreground' : 'text-muted-foreground hover:bg-muted hover:text-foreground');
                                            return (
                                                <li key={entry.id}>
                                                    {entry.href ? (
                                                        <Link href={entry.href} className={classes}>{entry.label}<ArrowUpRight aria-hidden="true" className="size-3.5 shrink-0" /><span className="sr-only"> (abre outra tela)</span></Link>
                                                    ) : (
                                                        <button type="button" aria-current={current ? 'page' : undefined} onClick={() => choose(entry)} className={classes}>{entry.label}</button>
                                                    )}
                                                </li>
                                            );
                                        })}
                                    </ul>
                                </div>
                            );
                        })}
                    </nav>
                </div>

                <div className="min-h-[600px] min-w-0 rounded-[var(--radius-panel)] border border-border bg-card p-4 shadow-[var(--shadow-card)]">
                    {tab === 'general' && <GeneralSettings initial={initialOrgSettings} care />}
                    {tab === 'branding' && <div className="space-y-8"><WorkspaceAppearanceSettings initial={initialWorkspace} canManage={can('settings:manage_organization')} /><BrandingSettings initial={initialOrgSettings} care /></div>}
                    {tab === 'profile' && <ProfileSettings />}
                    {tab === 'pipeline' && <LeadFunnelSettings initial={initialLeadFunnel} />}
                    {tab === 'channels' && <ChannelSettings initialWhatsApp={initialWhatsApp} canManage={can('integrations:manage')}><InboxSlaSettings initial={initialSla} canManage={can('settings:manage_organization')} /></ChannelSettings>}
                    {schedulingOpened && (
                        <div hidden={tab !== 'scheduling'}>
                            <SchedulingSettings initial={initialScheduling} canManage={can('settings:manage_organization')} legacy={legacyKnowledge} area={schedulingArea}
                                onAreaChange={(next) => { const entry = careSettingsEntryFor('scheduling', next); if (entry) choose(entry); }} />
                        </div>
                    )}
                    {tab === 'alerts' && <div className="space-y-5"><AlertCenterSettings canManage={can('settings:manage_organization')} /><AlertRulesSettings canManage={can('settings:manage_organization')} /><AgendaAlertSettings canManage={can('settings:manage_organization')} /></div>}
                    {tab === 'survey' && <PatientSurveySettings canManage={can('settings:manage_organization')} />}
                    {tab === 'users' && <UsersSettings />}
                    {tab === 'security' && <SecurityTab />}
                    {tab === 'audit' && <AuditLogTab />}
                </div>
            </div>
        </div>
    );
}

export function SettingsClientPage(props: SettingsPageProps) {
    return props.initialWorkspace?.layout === 'care' ? <CareSettingsPage {...props} /> : <CommercialSettingsPage {...props} />;
}
