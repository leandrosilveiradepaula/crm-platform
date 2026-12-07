'use client';

import { useEffect, useState } from 'react';
import { Loader2, NotebookPen, Save } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { ThemeSelect } from '@/components/ui/theme/ThemeComponents';
import { getSessionNotesSettings, saveSessionNotesSettings } from '@/app/(dashboard)/settings/scheduling-actions';
import type { SessionNotesSettings as Settings } from '@/config/session-notes';

type Member = { id: string; name: string; role: string | null };
type Professional = { id: string; name: string };

/**
 * Configurações → Agenda → Anotações de atendimento: audios the professionals
 * send to the clinic's WhatsApp become text on the patient's record. Who
 * reads them: administrators, the users ticked here, and each professional
 * their own, through the CRM user an administrator links to them here.
 */
export function SessionNotesSettings({ canManage }: { canManage: boolean }) {
    const [data, setData] = useState<{ settings: Settings; members: Member[]; professionals: Professional[] } | null>(null);
    const [failed, setFailed] = useState(false);
    const [saving, setSaving] = useState(false);

    useEffect(() => {
        if (!canManage) return;
        let alive = true;
        getSessionNotesSettings().then((value) => { if (alive) setData(value); }).catch(() => { if (alive) setFailed(true); });
        return () => { alive = false; };
    }, [canManage]);

    if (!canManage) return null;
    if (!data) {
        return (
            <p role="status" className="rounded-[var(--radius-control)] border border-border bg-surface-subtle p-3 text-metadata-ui text-muted-foreground">
                {failed ? 'Não foi possível carregar as anotações de atendimento.' : 'Carregando as anotações de atendimento...'}
            </p>
        );
    }

    const { settings, members, professionals } = data;
    const set = (patch: Partial<Settings>) => setData({ ...data, settings: { ...settings, ...patch } });
    const toggle = (id: string, on: boolean) => set({ viewerIds: on ? [...settings.viewerIds, id] : settings.viewerIds.filter((item) => item !== id) });
    const others = members.filter((member) => member.role !== 'admin');
    const link = (professionalId: string, userId: string) => {
        const next = { ...settings.professionalUsers };
        if (userId) next[professionalId] = userId; else delete next[professionalId];
        set({ professionalUsers: next });
    };

    const save = async () => {
        setSaving(true);
        const result = await saveSessionNotesSettings(settings).catch(() => ({ success: false as const, error: 'Você não tem permissão para alterar.' }));
        setSaving(false);
        if (!result.success) { toast.error(result.error); return; }
        setData({ ...data, settings: result.value });
        toast.success('Anotações de atendimento salvas.');
    };

    return (
        <section aria-labelledby="session-notes-title" className="space-y-5 rounded-[var(--radius-panel)] border border-border bg-surface-raised p-4" data-qa-region="session-notes-settings">
            <div className="flex items-start justify-between gap-3">
                <div className="flex min-w-0 items-start gap-3">
                    <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary"><NotebookPen className="h-4 w-4" /></span>
                    <div className="min-w-0">
                        <h4 id="session-notes-title" className="ds-type-body font-semibold text-foreground">Anotações de atendimento por áudio</h4>
                        <p id="session-notes-help" className="text-metadata-ui text-muted-foreground">
                            Depois do atendimento, o profissional manda um áudio para o WhatsApp da clínica. O CRM transcreve com a chave da OpenAI
                            (Agente IA → Conexão), descobre o paciente pelo nome falado ou pela agenda do dia e salva o texto na ficha, com o áudio original.
                            Se ficar em dúvida, pergunta ao profissional antes de salvar. O profissional precisa ter o WhatsApp no cadastro de Profissionais.
                        </p>
                    </div>
                </div>
                <Switch id="session-notes-on" aria-label="Receber anotações por áudio" aria-describedby="session-notes-help"
                    checked={settings.enabled} onCheckedChange={(checked) => set({ enabled: checked })} />
            </div>

            <fieldset className="space-y-2 border-t border-border pt-4">
                <legend className="ds-type-body font-medium text-foreground">Quem pode ler as anotações</legend>
                <p className="text-metadata-ui text-muted-foreground">
                    São dados de saúde. Administradores sempre leem. Marque abaixo quem mais pode ler todas. Cada leitura fica registrada na auditoria.
                </p>
                {others.length ? (
                    <ul className="grid gap-2 sm:grid-cols-2">
                        {others.map((member) => (
                            <li key={member.id} className="flex items-center gap-2">
                                <Checkbox id={`session-viewer-${member.id}`} checked={settings.viewerIds.includes(member.id)}
                                    onCheckedChange={(checked) => toggle(member.id, checked === true)} />
                                <Label htmlFor={`session-viewer-${member.id}`} className="ds-type-body text-foreground">{member.name}</Label>
                            </li>
                        ))}
                    </ul>
                ) : <p className="text-metadata-ui text-muted-foreground">Não há outros usuários além dos administradores.</p>}
            </fieldset>

            <fieldset className="space-y-2 border-t border-border pt-4">
                <legend className="ds-type-body font-medium text-foreground">Usuário de cada profissional</legend>
                <p className="text-metadata-ui text-muted-foreground">
                    Ligue o cadastro de cada profissional ao usuário dele no CRM. Com isso ele abre a Minha agenda com os próprios pacientes
                    e lê as próprias anotações. Sem essa ligação, só quem está marcado acima e os administradores leem.
                    Também dá para escolher ao convidar ou editar a pessoa em Equipe (perfil Terapeuta).
                </p>
                {professionals.length ? (
                    <ul className="grid gap-3 sm:grid-cols-2">
                        {professionals.map((professional) => (
                            <li key={professional.id} className="space-y-1">
                                <Label htmlFor={`session-professional-${professional.id}`} className="ds-type-body text-foreground">{professional.name}</Label>
                                <ThemeSelect id={`session-professional-${professional.id}`} className="h-10 w-full"
                                    value={settings.professionalUsers[professional.id] ?? ''}
                                    onChange={(event) => link(professional.id, event.target.value)}>
                                    <option value="">Sem usuário no CRM</option>
                                    {members.map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}
                                </ThemeSelect>
                            </li>
                        ))}
                    </ul>
                ) : <p className="text-metadata-ui text-muted-foreground">Cadastre os profissionais em Agenda para ligá-los a um usuário.</p>}
            </fieldset>

            <div className="flex justify-end">
                <Button type="button" onClick={save} disabled={saving}>
                    {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Salvar anotações
                </Button>
            </div>
        </section>
    );
}
