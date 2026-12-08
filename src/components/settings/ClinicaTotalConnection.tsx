'use client';

import { useEffect, useState } from 'react';
import { CheckCircle2, Link2, Loader2, PlugZap, Save, Search, Trash2, UserPlus, XCircle } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ThemeSelect } from '@/components/ui/theme/ThemeComponents';
import {
    findClinicaTotalProfessionals, getClinicaTotalConnection, listClinicaTotalProfessionals, removeClinicaTotalKey, saveClinicaTotalKey, testClinicaTotalConnection,
} from '@/app/(dashboard)/settings/clinica-total-actions';
import { matchesProfessionalSearch, mergeProfessionals, type ClinicaTotalConnectionView, type ClinicaTotalProfessional } from '@/config/clinica-total';
import { SCHEDULING_LIMITS, newProfessional, type SchedulingProfessional, type SchedulingServiceItem } from '@/config/scheduling';

const labelClass = 'text-muted-foreground text-metadata-ui font-semibold tracking-normal';
const EMPTY: ClinicaTotalConnectionView = { hasKey: false, keyHint: null, encryptionReady: true, lastTest: null };
const newId = () => `p-${Math.random().toString(36).slice(2, 10)}`;

/**
 * Configurações → Agenda, when the Clínica Total is the official agenda: the
 * key sent by its support (saved encrypted, never shown again) and which
 * professional of the CRM is which one there. The CRM only reads it for now.
 */
export function ClinicaTotalConnection({ professionals, services, onProfessionalsChange }: {
    professionals: SchedulingProfessional[];
    services: SchedulingServiceItem[];
    onProfessionalsChange: (next: SchedulingProfessional[]) => void;
}) {
    const [view, setView] = useState<ClinicaTotalConnectionView>(EMPTY);
    const [apiKey, setApiKey] = useState('');
    const [busy, setBusy] = useState<'save' | 'test' | 'remove' | 'list' | 'find' | null>(null);
    const [remote, setRemote] = useState<ClinicaTotalProfessional[] | null>(null);
    const [search, setSearch] = useState('');

    useEffect(() => {
        let alive = true;
        getClinicaTotalConnection().then((value) => { if (alive) setView(value); }).catch(() => undefined);
        return () => { alive = false; };
    }, []);

    const report = (test: { ok: boolean; message: string }) => (test.ok ? toast.success(test.message) : toast.error(test.message));
    const save = async () => {
        setBusy('save');
        try {
            const result = await saveClinicaTotalKey(apiKey);
            if (!result.success) { toast.error(result.error); return; }
            setView(result.value.view);
            setApiKey('');
            report(result.value.test);
        } catch { toast.error('Não foi possível salvar agora.'); } finally { setBusy(null); }
    };
    const test = async () => {
        setBusy('test');
        try {
            const result = await testClinicaTotalConnection();
            if (!result.success) { toast.error(result.error); return; }
            setView(result.value.view);
            report(result.value.test);
        } catch { toast.error('Não foi possível testar agora.'); } finally { setBusy(null); }
    };
    const remove = async () => {
        setBusy('remove');
        try {
            const result = await removeClinicaTotalKey();
            if (!result.success) { toast.error(result.error); return; }
            setView(result.value);
            setRemote(null);
            toast.success('Chave removida. O CRM deixou de ler o Clínica Total.');
        } catch { toast.error('Não foi possível remover agora.'); } finally { setBusy(null); }
    };
    // Someone missing from the list: ask the Clínica Total by name and add what it finds.
    const find = async () => {
        const text = search.trim();
        if (text.length < 3) return;
        setBusy('find');
        try {
            const result = await findClinicaTotalProfessionals(text);
            if (!result.success) { toast.error(result.error); return; }
            if (!result.value.length) {
                toast.error(`O Clínica Total não achou nenhum profissional com "${text}". A chave da API pode não ver essa filial: peça ao suporte do Clínica Total para liberar todas as filiais na integração.`);
                return;
            }
            setRemote((current) => mergeProfessionals(current ?? [], result.value));
            toast.success(`${result.value.length} ${result.value.length === 1 ? 'encontrado' : 'encontrados'}. Escolha na lista ao lado do nome e salve.`);
        } catch { toast.error('Não foi possível buscar agora.'); } finally { setBusy(null); }
    };
    const load = async () => {
        setBusy('list');
        try {
            const result = await listClinicaTotalProfessionals();
            if (!result.success) { toast.error(result.error); return; }
            setRemote(result.value);
        } catch { toast.error('Não foi possível carregar agora.'); } finally { setBusy(null); }
    };

    const linked = new Set(professionals.map((item) => item.clinicaTotalId).filter(Boolean));
    // Only active people are offered to add; the inactive ones are there to link someone who still has hours.
    const missing = (remote ?? []).filter((item) => item.active !== false && !linked.has(item.code));
    const optionLabel = (item: ClinicaTotalProfessional) => `${item.name}${item.specialty ? ` · ${item.specialty}` : ''}${item.active === false ? ' (inativo no Clínica Total)' : ''}`;
    // The selects below always list everyone; the search shows its result in its own box.
    const optionsFor = () => remote ?? [];
    const matches = search.trim().length >= 2 ? (remote ?? []).filter((item) => matchesProfessionalSearch(item, search)) : [];
    const link = (id: string, code: number | null) =>
        onProfessionalsChange(professionals.map((item) => (item.id === id ? { ...item, clinicaTotalId: code } : item.clinicaTotalId === code && code !== null ? { ...item, clinicaTotalId: null } : item)));
    const addMissing = () => {
        const room = SCHEDULING_LIMITS.professionals - professionals.length;
        const added = missing.slice(0, Math.max(0, room)).map((item): SchedulingProfessional =>
            newProfessional(newId(), item.name, services.map((service) => service.id), item.code));
        onProfessionalsChange([...professionals, ...added]);
        toast.success(added.length < missing.length
            ? `${added.length} adicionados. O limite é ${SCHEDULING_LIMITS.professionals} profissionais.`
            : `${added.length} ${added.length === 1 ? 'profissional adicionado' : 'profissionais adicionados'}. Salve a agenda para guardar.`);
    };

    return (
        <div className="space-y-4 rounded-[var(--radius-control)] border border-border bg-card p-3" data-qa-region="clinica-total-connection">
            <div className="space-y-1">
                <p className="ds-type-body font-semibold text-foreground">Conexão com o Clínica Total</p>
                <p className="text-metadata-ui text-muted-foreground">
                    Com a chave salva, a Agenda e a Minha agenda mostram os horários, as vagas livres e a presença registrados no Clínica Total. Por enquanto o CRM só lê: marcar, desmarcar e registrar presença continuam sendo feitos lá.
                </p>
            </div>

            {!view.encryptionReady && (
                <p role="alert" className="rounded-[var(--radius-control)] border border-warning bg-warning-subtle p-2 text-metadata-ui text-foreground">O servidor ainda não tem a chave de criptografia (CRM_SECRETS_KEY). Sem ela a chave não pode ser salva.</p>
            )}

            <div className="flex flex-wrap items-end gap-2">
                <div className="min-w-0 flex-1 basis-56 space-y-1">
                    <Label htmlFor="clinica-total-key" className={labelClass}>Chave da API (enviada pelo suporte do Clínica Total)</Label>
                    <Input id="clinica-total-key" type="password" autoComplete="off" spellCheck={false} value={apiKey} maxLength={128}
                        placeholder={view.hasKey ? `Chave salva, final ${view.keyHint ?? ''}` : 'Cole a chave aqui'} onChange={(event) => setApiKey(event.target.value)} />
                </div>
                <Button type="button" disabled={!apiKey.trim() || busy !== null || !view.encryptionReady} onClick={() => void save()}>
                    {busy === 'save' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} {view.hasKey ? 'Trocar chave' : 'Salvar chave'}
                </Button>
            </div>

            <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <p role="status" className="flex items-center gap-2 text-metadata-ui text-foreground">
                    {view.lastTest ? (view.lastTest.ok
                        ? <CheckCircle2 aria-hidden="true" className="h-4 w-4 shrink-0 text-success-readable" />
                        : <XCircle aria-hidden="true" className="h-4 w-4 shrink-0 text-destructive-readable" />) : <PlugZap aria-hidden="true" className="h-4 w-4 shrink-0 text-muted-foreground" />}
                    {view.lastTest
                        ? `${view.lastTest.message} (${new Date(view.lastTest.at).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })})`
                        : view.hasKey ? 'Chave salva, ainda não testada.' : 'Nenhuma chave salva.'}
                </p>
                {view.hasKey && (
                    <div className="flex flex-wrap gap-2">
                        <Button type="button" variant="outline" size="sm" disabled={busy !== null} onClick={() => void test()}>
                            {busy === 'test' ? <Loader2 className="h-4 w-4 animate-spin" /> : <PlugZap className="h-4 w-4" />} Testar
                        </Button>
                        <Button type="button" variant="ghost" size="sm" disabled={busy !== null} onClick={() => void remove()}>
                            {busy === 'remove' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Trash2 className="h-4 w-4" />} Remover chave
                        </Button>
                    </div>
                )}
            </div>

            {view.hasKey && (
                <div className="space-y-3 border-t border-border pt-3">
                    <div className="space-y-1">
                        <p className="ds-type-body font-semibold text-foreground">Profissionais</p>
                        <p className="text-metadata-ui text-muted-foreground">
                            Ligue cada profissional do CRM ao mesmo profissional no Clínica Total. É isso que mostra o dia certo na Minha agenda de cada psicólogo. Depois, salve a agenda.
                        </p>
                    </div>
                    {remote === null ? (
                        <Button type="button" variant="outline" size="sm" disabled={busy !== null} onClick={() => void load()}>
                            {busy === 'list' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Link2 className="h-4 w-4" />} Ligar profissionais
                        </Button>
                    ) : (
                        <>
                            <div className="max-w-xl space-y-1">
                                <Label htmlFor="clinica-total-search" className={labelClass}>Procurar no Clínica Total (parte do nome)</Label>
                                <div className="flex flex-wrap gap-2">
                                    <Input id="clinica-total-search" className="min-w-0 flex-1 basis-48" value={search} maxLength={60} placeholder="Ex.: Polvani" onChange={(event) => setSearch(event.target.value)}
                                        onKeyDown={(event) => { if (event.key === 'Enter') { event.preventDefault(); void find(); } }} />
                                    <Button type="button" variant="outline" disabled={busy !== null || search.trim().length < 3} onClick={() => void find()}>
                                        {busy === 'find' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Search className="h-4 w-4" />} Buscar no Clínica Total
                                    </Button>
                                </div>
                                <p className="text-metadata-ui text-muted-foreground">Digite parte do nome: o resultado aparece logo abaixo, para ligar a um profissional do CRM. Se não aparecer, clique em Buscar no Clínica Total.</p>
                            </div>
                            {search.trim().length >= 2 && (
                                <div role="region" aria-label="Resultado da busca" className="space-y-2 rounded-[var(--radius-control)] border border-primary/40 bg-primary/5 p-3">
                                    {matches.length === 0 ? (
                                        <p className="text-metadata-ui text-foreground">Ninguém com &quot;{search.trim()}&quot; na lista. Clique em Buscar no Clínica Total para perguntar a ele.</p>
                                    ) : (
                                        <ul className="space-y-2">
                                            {matches.slice(0, 12).map((item) => {
                                                const owner = professionals.find((professional) => professional.clinicaTotalId === item.code) ?? null;
                                                return (
                                                    <li key={item.code} className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between sm:gap-3">
                                                        <span className="ds-type-body text-foreground">{optionLabel(item)}</span>
                                                        <ThemeSelect aria-label={`Ligar ${item.name} a um profissional do CRM`} className="h-10 w-full sm:w-72" value={owner?.id ?? ''}
                                                            onChange={(event) => {
                                                                if (event.target.value) link(event.target.value, item.code);
                                                                else if (owner) link(owner.id, null);
                                                            }}>
                                                            <option value="">Não ligado no CRM</option>
                                                            {professionals.map((professional) => (
                                                                <option key={professional.id} value={professional.id}>
                                                                    {professional.name || 'Sem nome'}{professional.clinicaTotalId && professional.clinicaTotalId !== item.code ? ' (já ligado a outro)' : ''}
                                                                </option>
                                                            ))}
                                                        </ThemeSelect>
                                                    </li>
                                                );
                                            })}
                                        </ul>
                                    )}
                                    <p className="text-metadata-ui text-muted-foreground">Depois de ligar, clique em Salvar no fim da página.</p>
                                </div>
                            )}
                            {professionals.length > 0 && (
                                <ul className="grid gap-2 sm:grid-cols-2">
                                    {professionals.map((professional) => (
                                        <li key={professional.id} className="space-y-1">
                                            <Label htmlFor={`clinica-total-${professional.id}`} className={labelClass}>{professional.name || 'Sem nome'}</Label>
                                            <ThemeSelect id={`clinica-total-${professional.id}`} className="h-10 w-full" value={professional.clinicaTotalId ? String(professional.clinicaTotalId) : ''}
                                                onChange={(event) => link(professional.id, event.target.value ? Number(event.target.value) : null)}>
                                                <option value="">Não ligado</option>
                                                {optionsFor().map((item) => (
                                                    <option key={item.code} value={item.code}>{optionLabel(item)}</option>
                                                ))}
                                            </ThemeSelect>
                                        </li>
                                    ))}
                                </ul>
                            )}
                            {missing.length > 0 && (
                                <div className="flex flex-wrap items-center gap-2">
                                    <p className="text-metadata-ui text-muted-foreground">{`${missing.length} ${missing.length === 1 ? 'profissional do Clínica Total ainda não está' : 'profissionais do Clínica Total ainda não estão'} no CRM.`}</p>
                                    <Button type="button" variant="outline" size="sm" disabled={professionals.length >= SCHEDULING_LIMITS.professionals} onClick={addMissing}>
                                        <UserPlus className="h-4 w-4" /> Adicionar ao CRM
                                    </Button>
                                </div>
                            )}
                        </>
                    )}
                </div>
            )}
        </div>
    );
}
