'use client';

import { useEffect, useState } from 'react';
import { ArrowDown, ArrowUp, Eye, EyeOff, Loader2, Plus, Save, Smile, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { ThemeSelect } from '@/components/ui/theme/ThemeComponents';
import { SurveyForm } from '@/components/survey/SurveyForm';
import { getPatientSurveySettings, savePatientSurveySettings } from '@/app/(dashboard)/settings/survey-actions';
import {
    PATIENT_SURVEY_LIMITS, SURVEY_ALERT_MAX_SCORES, SURVEY_DELAY_DAYS, SURVEY_EXPIRES_DAYS, SURVEY_MIN_DAYS, SURVEY_NPS_ALERT_MAX, SURVEY_PERIODIC_DAYS,
    patientSurveyIssues, questionText, surveyMessage, type PatientSurveySettings as Settings, type SurveyQuestion,
} from '@/config/patient-survey';

const labelClass = 'text-muted-foreground text-metadata-ui font-semibold tracking-normal';
const sectionClass = 'space-y-3 border-t border-border pt-4';
const PERIODIC_LABEL = (days: number) => (days === 0 ? 'Não enviar' : days < 60 ? `A cada ${days} dias` : `A cada ${Math.round(days / 30)} meses`);
const DELAY_LABEL: Record<number, string> = { 0: 'No mesmo dia', 1: 'No dia seguinte', 2: 'Dois dias depois' };
const ALERT_LABEL: Record<number, string> = { 1: 'Nota 1', 2: 'Nota 1 ou 2', 3: 'Nota 1, 2 ou 3' };
const NPS_ALERT_LABEL: Record<number, string> = { [-1]: 'Não avisar pela recomendação', 0: 'Recomendação 0', 3: 'Recomendação de 0 a 3', 6: 'Recomendação de 0 a 6' };

function Toggle({ id, label, hint, checked, onChange }: { id: string; label: string; hint?: string; checked: boolean; onChange: (value: boolean) => void }) {
    return (
        <div className="flex items-start justify-between gap-4">
            <div className="min-w-0">
                <Label htmlFor={id} className="ds-type-body font-medium text-foreground">{label}</Label>
                {hint && <p id={`${id}-hint`} className="text-metadata-ui text-muted-foreground">{hint}</p>}
            </div>
            <Switch id={id} checked={checked} onCheckedChange={onChange} aria-describedby={hint ? `${id}-hint` : undefined} />
        </div>
    );
}

/**
 * Configurações → Pesquisa: everything the patient reads and every rule of
 * the satisfaction survey (when it goes out, how often, what is a low
 * rating), with a preview of the page the patient opens.
 */
export function PatientSurveySettings({ canManage }: { canManage: boolean }) {
    const [settings, setSettings] = useState<Settings | null>(null);
    const [linkBase, setLinkBase] = useState('');
    const [failed, setFailed] = useState(false);
    const [saving, setSaving] = useState(false);
    const [preview, setPreview] = useState(false);

    useEffect(() => {
        if (!canManage) return;
        let alive = true;
        getPatientSurveySettings()
            .then((value) => { if (alive) { setSettings(value.settings); setLinkBase(value.linkBase); } })
            .catch(() => { if (alive) setFailed(true); });
        return () => { alive = false; };
    }, [canManage]);

    if (!canManage) {
        return <p className="rounded-[var(--radius-control)] border border-border bg-surface-subtle p-3 text-metadata-ui text-muted-foreground">Só administradores configuram a pesquisa de satisfação.</p>;
    }
    if (!settings) {
        return (
            <p role="status" className="rounded-[var(--radius-control)] border border-border bg-surface-subtle p-3 text-metadata-ui text-muted-foreground">
                {failed ? 'Não foi possível carregar a pesquisa.' : 'Carregando a pesquisa...'}
            </p>
        );
    }

    const set = (patch: Partial<Settings>) => setSettings({ ...settings, ...patch });
    const setQuestion = (index: number, patch: Partial<SurveyQuestion>) => set({ questions: settings.questions.map((question, i) => (i === index ? { ...question, ...patch } : question)) });
    const moveQuestion = (index: number, delta: number) => {
        const next = [...settings.questions];
        const [item] = next.splice(index, 1);
        next.splice(index + delta, 0, item);
        set({ questions: next });
    };
    const addQuestion = () => set({ questions: [...settings.questions, { id: `q${Date.now().toString(36)}`, text: '', about: 'clinic', team: false }] });
    const issues = patientSurveyIssues(settings);
    const messageMissingLink = !settings.message.includes('{link}');
    const sampleMessage = surveyMessage(settings, { name: 'Maria Souza', clinic: 'sua clínica', link: `${linkBase}…` });

    const save = async () => {
        if (messageMissingLink) { toast.error('A mensagem precisa ter {link}, senão o paciente não consegue responder.'); return; }
        if (settings.questions.some((question) => !question.text.trim())) { toast.error('Escreva o texto de cada pergunta ou remova as vazias.'); return; }
        setSaving(true);
        const result = await savePatientSurveySettings(settings).catch(() => ({ success: false as const, error: 'Não foi possível salvar a pesquisa.' }));
        setSaving(false);
        if (!result.success) { toast.error(result.error); return; }
        setSettings(result.value);
        toast.success('Pesquisa salva.');
    };

    return (
        <section aria-labelledby="survey-settings-title" className="space-y-5 rounded-[var(--radius-panel)] border border-border bg-surface-raised p-4" data-qa-region="patient-survey-settings">
            <div className="flex flex-wrap items-start gap-3">
                <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary"><Smile className="h-4 w-4" /></span>
                <div className="min-w-0 flex-1">
                    <h3 id="survey-settings-title" className="ds-type-body font-semibold text-foreground">Pesquisa de satisfação</h3>
                    <p className="text-metadata-ui text-muted-foreground">
                        O paciente recebe um link no WhatsApp e responde em menos de 1 minuto. Os resultados aparecem em Indicadores → Satisfação.
                    </p>
                </div>
                <Button type="button" variant="outline" size="sm" onClick={() => setPreview(!preview)} aria-pressed={preview}>
                    {preview ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />} {preview ? 'Fechar prévia' : 'Ver como o paciente vê'}
                </Button>
            </div>

            {preview && (
                <div className="mx-auto max-w-xl rounded-[var(--radius-panel)] border border-dashed border-primary/50 bg-background p-4" aria-label="Prévia da pesquisa">
                    <SurveyForm preview view={{
                        clinic: '', logoUrl: null, intro: settings.intro, thanks: settings.thanks, patientFirstName: 'Maria',
                        questions: settings.questions.filter((question) => question.text.trim()).map((question) => ({ id: question.id, text: questionText(question, 'Dra. Ana') })),
                        nps: settings.nps.enabled ? settings.nps.text : null, comment: settings.comment.enabled ? settings.comment.text : null,
                    }} />
                </div>
            )}

            <Toggle id="survey-enabled" label="Enviar a pesquisa automaticamente" checked={settings.enabled} onChange={(enabled) => set({ enabled })}
                hint="Desligada, nada sai sozinho; um administrador ainda pode enviar pela ficha do paciente." />

            {issues.length > 0 && (
                <ul className="space-y-1 rounded-[var(--radius-control)] border border-warning/40 bg-warning-subtle p-3 text-metadata-ui text-warning-readable">
                    {issues.map((issue) => <li key={issue}>{issue}</li>)}
                </ul>
            )}

            <fieldset className={sectionClass}>
                <legend className="ds-type-body font-medium text-foreground">Quando enviar</legend>
                <Toggle id="survey-first" label="Depois da primeira consulta" checked={settings.triggers.first} onChange={(first) => set({ triggers: { ...settings.triggers, first } })} />
                <Toggle id="survey-closing" label="No encerramento ou alta" hint="Quando o paciente vai para uma etapa de encerramento na jornada." checked={settings.triggers.closing} onChange={(closing) => set({ triggers: { ...settings.triggers, closing } })} />
                <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
                    <div className="space-y-1">
                        <Label htmlFor="survey-periodic" className={labelClass}>Durante o acompanhamento</Label>
                        <ThemeSelect id="survey-periodic" value={String(settings.triggers.periodicDays)} onChange={(event) => set({ triggers: { ...settings.triggers, periodicDays: Number(event.target.value) } })} className="h-10 w-full">
                            {SURVEY_PERIODIC_DAYS.map((days) => <option key={days} value={days}>{PERIODIC_LABEL(days)}</option>)}
                        </ThemeSelect>
                    </div>
                    <div className="space-y-1">
                        <Label htmlFor="survey-min" className={labelClass}>No máximo uma pesquisa a cada</Label>
                        <ThemeSelect id="survey-min" value={String(settings.minDaysBetween)} onChange={(event) => set({ minDaysBetween: Number(event.target.value) })} className="h-10 w-full">
                            {SURVEY_MIN_DAYS.map((days) => <option key={days} value={days}>{`${days} dias`}</option>)}
                        </ThemeSelect>
                    </div>
                    <div className="space-y-1">
                        <Label htmlFor="survey-delay" className={labelClass}>Enviar depois da consulta</Label>
                        <ThemeSelect id="survey-delay" value={String(settings.delayDays)} onChange={(event) => set({ delayDays: Number(event.target.value) })} className="h-10 w-full">
                            {SURVEY_DELAY_DAYS.map((days) => <option key={days} value={days}>{DELAY_LABEL[days]}</option>)}
                        </ThemeSelect>
                    </div>
                    <div className="space-y-1">
                        <Label htmlFor="survey-expires" className={labelClass}>O link vale por</Label>
                        <ThemeSelect id="survey-expires" value={String(settings.expiresDays)} onChange={(event) => set({ expiresDays: Number(event.target.value) })} className="h-10 w-full">
                            {SURVEY_EXPIRES_DAYS.map((days) => <option key={days} value={days}>{`${days} dias`}</option>)}
                        </ThemeSelect>
                    </div>
                </div>
                <p className="text-metadata-ui text-muted-foreground">
                    O envio sai uma vez por dia, de manhã, junto com os lembretes. Quem pediu para não receber, faltou ou não virou paciente não recebe.
                </p>
            </fieldset>

            <fieldset className={sectionClass}>
                <legend className="ds-type-body font-medium text-foreground">Perguntas de 1 a 5</legend>
                <p className="text-metadata-ui text-muted-foreground">Use {'{profissional}'} para colocar o nome de quem atendeu. Todas as perguntas são opcionais para o paciente.</p>
                <ol className="space-y-3">
                    {settings.questions.map((question, index) => (
                        <li key={question.id} className="space-y-2 rounded-[var(--radius-control)] border border-border p-3">
                            <div className="flex items-start gap-2">
                                <div className="min-w-0 flex-1 space-y-1">
                                    <Label htmlFor={`survey-q-${question.id}`} className={labelClass}>{`Pergunta ${index + 1}`}</Label>
                                    <Input id={`survey-q-${question.id}`} value={question.text} maxLength={PATIENT_SURVEY_LIMITS.question} onChange={(event) => setQuestion(index, { text: event.target.value })} />
                                </div>
                                <div className="flex shrink-0 gap-1 pt-6">
                                    <Button type="button" variant="ghost" size="icon" aria-label={`Subir pergunta ${index + 1}`} disabled={index === 0} onClick={() => moveQuestion(index, -1)}><ArrowUp className="h-4 w-4" /></Button>
                                    <Button type="button" variant="ghost" size="icon" aria-label={`Descer pergunta ${index + 1}`} disabled={index === settings.questions.length - 1} onClick={() => moveQuestion(index, 1)}><ArrowDown className="h-4 w-4" /></Button>
                                    <Button type="button" variant="ghost" size="icon" aria-label={`Remover pergunta ${index + 1}`} onClick={() => set({ questions: settings.questions.filter((_, i) => i !== index) })}><Trash2 className="h-4 w-4" /></Button>
                                </div>
                            </div>
                            <div className="grid gap-3 sm:grid-cols-2">
                                <div className="space-y-1">
                                    <Label htmlFor={`survey-q-about-${question.id}`} className={labelClass}>Avalia</Label>
                                    <ThemeSelect id={`survey-q-about-${question.id}`} value={question.about} onChange={(event) => setQuestion(index, { about: event.target.value === 'professional' ? 'professional' : 'clinic', team: event.target.value === 'professional' ? false : question.team })} className="h-10 w-full">
                                        <option value="clinic">A clínica (recepção, administrativo, estrutura)</option>
                                        <option value="professional">O profissional que atendeu</option>
                                    </ThemeSelect>
                                </div>
                                <div className="flex items-end">
                                    {question.about === 'clinic' ? (
                                        <label className="flex items-center gap-2 ds-type-body text-foreground">
                                            <input type="checkbox" className="h-4 w-4 accent-[var(--color-primary)]" checked={question.team} onChange={(event) => setQuestion(index, { team: event.target.checked })} />
                                            A equipe vê a média (sem nomes)
                                        </label>
                                    ) : (
                                        <p className="text-metadata-ui text-muted-foreground">Só administradores veem as notas dos profissionais.</p>
                                    )}
                                </div>
                            </div>
                        </li>
                    ))}
                </ol>
                {settings.questions.length < PATIENT_SURVEY_LIMITS.questions && (
                    <Button type="button" variant="outline" size="sm" onClick={addQuestion}><Plus className="h-4 w-4" /> Adicionar pergunta</Button>
                )}
            </fieldset>

            <fieldset className={sectionClass}>
                <legend className="ds-type-body font-medium text-foreground">Recomendação e comentário</legend>
                <Toggle id="survey-nps" label="Perguntar de 0 a 10 se recomendaria a clínica" checked={settings.nps.enabled} onChange={(enabled) => set({ nps: { ...settings.nps, enabled } })} />
                {settings.nps.enabled && (
                    <div className="space-y-1">
                        <Label htmlFor="survey-nps-text" className={labelClass}>Texto da pergunta</Label>
                        <Input id="survey-nps-text" value={settings.nps.text} maxLength={PATIENT_SURVEY_LIMITS.nps} onChange={(event) => set({ nps: { ...settings.nps, text: event.target.value } })} />
                    </div>
                )}
                <Toggle id="survey-comment" label="Campo para comentário" checked={settings.comment.enabled} onChange={(enabled) => set({ comment: { ...settings.comment, enabled } })} />
                {settings.comment.enabled && (
                    <div className="space-y-1">
                        <Label htmlFor="survey-comment-text" className={labelClass}>Texto acima do campo</Label>
                        <Input id="survey-comment-text" value={settings.comment.text} maxLength={PATIENT_SURVEY_LIMITS.commentPrompt} onChange={(event) => set({ comment: { ...settings.comment, text: event.target.value } })} />
                    </div>
                )}
            </fieldset>

            <fieldset className={sectionClass}>
                <legend className="ds-type-body font-medium text-foreground">Textos para o paciente</legend>
                <div className="space-y-1">
                    <Label htmlFor="survey-message" className={labelClass}>Mensagem do WhatsApp</Label>
                    <Textarea id="survey-message" rows={3} value={settings.message} maxLength={PATIENT_SURVEY_LIMITS.message} aria-invalid={messageMissingLink || undefined} aria-describedby="survey-message-help"
                        onChange={(event) => set({ message: event.target.value })} />
                    <p id="survey-message-help" className={`text-metadata-ui ${messageMissingLink ? 'text-destructive' : 'text-muted-foreground'}`}>
                        {messageMissingLink ? 'Coloque {link} na mensagem.' : 'Use {nome} (primeiro nome), {clinica} e {link}.'}
                    </p>
                    <p className="rounded-[var(--radius-control)] bg-surface-subtle p-2 text-metadata-ui text-foreground"><span className="font-semibold">Exemplo: </span>{sampleMessage}</p>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-1">
                        <Label htmlFor="survey-intro" className={labelClass}>Abertura da página</Label>
                        <Textarea id="survey-intro" rows={2} value={settings.intro} maxLength={PATIENT_SURVEY_LIMITS.intro} onChange={(event) => set({ intro: event.target.value })} />
                    </div>
                    <div className="space-y-1">
                        <Label htmlFor="survey-thanks" className={labelClass}>Agradecimento depois de responder</Label>
                        <Textarea id="survey-thanks" rows={2} value={settings.thanks} maxLength={PATIENT_SURVEY_LIMITS.thanks} onChange={(event) => set({ thanks: event.target.value })} />
                    </div>
                </div>
            </fieldset>

            <fieldset className={sectionClass}>
                <legend className="ds-type-body font-medium text-foreground">Aviso de nota baixa</legend>
                <p className="text-metadata-ui text-muted-foreground">O aviso aparece na tela Hoje, só para administradores, com o nome do paciente para ligar.</p>
                <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-1">
                        <Label htmlFor="survey-alert" className={labelClass}>Avisar quando alguma pergunta receber</Label>
                        <ThemeSelect id="survey-alert" value={String(settings.alertMaxScore)} onChange={(event) => set({ alertMaxScore: Number(event.target.value) })} className="h-10 w-full">
                            {SURVEY_ALERT_MAX_SCORES.map((score) => <option key={score} value={score}>{ALERT_LABEL[score]}</option>)}
                        </ThemeSelect>
                    </div>
                    <div className="space-y-1">
                        <Label htmlFor="survey-nps-alert" className={labelClass}>Avisar também pela recomendação</Label>
                        <ThemeSelect id="survey-nps-alert" value={String(settings.npsAlertMax)} onChange={(event) => set({ npsAlertMax: Number(event.target.value) })} className="h-10 w-full" disabled={!settings.nps.enabled}>
                            {SURVEY_NPS_ALERT_MAX.map((value) => <option key={value} value={value}>{NPS_ALERT_LABEL[value]}</option>)}
                        </ThemeSelect>
                    </div>
                </div>
            </fieldset>

            <fieldset className={sectionClass}>
                <legend className="ds-type-body font-medium text-foreground">WhatsApp fora da janela de 24 horas</legend>
                <p className="text-metadata-ui text-muted-foreground">
                    Sem modelo aprovado, a pesquisa só sai sozinha para quem escreveu à clínica nas últimas 24 horas; as outras ficam em Hoje → “Pesquisas para enviar”.
                    Com o modelo aprovado pela Meta, sai para todos. O modelo recebe 2 valores: o primeiro nome e o link.
                </p>
                <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_10rem]">
                    <div className="space-y-1">
                        <Label htmlFor="survey-template" className={labelClass}>Nome do modelo aprovado</Label>
                        <Input id="survey-template" value={settings.template.name} maxLength={PATIENT_SURVEY_LIMITS.templateName} placeholder="Ex.: pesquisa_satisfacao"
                            onChange={(event) => set({ template: { ...settings.template, name: event.target.value.trim().toLowerCase() } })} />
                    </div>
                    <div className="space-y-1">
                        <Label htmlFor="survey-template-language" className={labelClass}>Idioma</Label>
                        <Input id="survey-template-language" value={settings.template.language} maxLength={PATIENT_SURVEY_LIMITS.templateLanguage}
                            onChange={(event) => set({ template: { ...settings.template, language: event.target.value.trim() } })} />
                    </div>
                </div>
            </fieldset>

            <div className={sectionClass}>
                <Toggle id="survey-ai" label="Resumo mensal dos comentários pela IA" checked={settings.aiSummary} onChange={(aiSummary) => set({ aiSummary })}
                    hint="No começo de cada mês a IA configurada em Assistente → Conexão resume os comentários do mês anterior. Só os comentários e as notas vão para a IA, sem nomes." />
            </div>

            <div className="flex justify-end border-t border-border pt-4">
                <Button type="button" onClick={() => void save()} disabled={saving}>
                    {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Salvar pesquisa
                </Button>
            </div>
        </section>
    );
}
