'use client';

import { useEffect, useId, useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import {
    getGuardianAuthorizationUrl, getPatientMinorRecord, removeGuardianAuthorization, saveGuardianAuthorization, savePatientBirthDate,
} from '@/app/(dashboard)/leads/minor-actions';
import { GUARDIAN_RELATIONSHIPS, GUARDIAN_RELATIONSHIP_LABELS, type GuardianRelationship } from '@/config/financial-guardian';
import { MINOR_AUTHORIZATION_MAX_BYTES, MINOR_AUTHORIZATION_MIMES, MINOR_PENDING_LABEL, isMinorOn, type PatientMinorRecord } from '@/config/patient-minor';

const field = 'h-9 w-full rounded-[var(--radius-control)] border border-input bg-background px-3 ds-type-body';
const day = (value: string) => new Date(`${value.slice(0, 10)}T00:00:00`).toLocaleDateString('pt-BR');

/** Birth date of the patient and, under 18, the guardian's written authorization. */
export function MinorAuthorization({ leadId }: { leadId: string }) {
    const id = useId();
    const [state, setState] = useState<{ record: PatientMinorRecord | null; today: string } | null>(null);
    const [birthDate, setBirthDate] = useState('');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState('');

    const apply = (result: Awaited<ReturnType<typeof getPatientMinorRecord>>) => {
        if (!result.success) { setError(result.error); return; }
        setState(result.value);
        setBirthDate(result.value.record?.birthDate ?? '');
    };
    useEffect(() => {
        let active = true;
        void getPatientMinorRecord(leadId).then((result) => { if (active) apply(result); });
        return () => { active = false; };
    }, [leadId]);

    if (!state) return error ? <p role="alert" className="py-2 text-metadata-ui text-destructive-readable">{error}</p> : null;
    const { record, today } = state;
    const minor = Boolean(record && isMinorOn(record.birthDate, today));
    const authorization = record?.authorization ?? null;

    const run = async (action: () => Promise<{ success: true } | { success: false; error: string }>, done: string) => {
        setBusy(true); setError('');
        try {
            const result = await action();
            if (!result.success) { setError(result.error); return false; }
            apply(await getPatientMinorRecord(leadId));
            toast.success(done);
            return true;
        } catch { setError('Não foi possível salvar.'); return false; } finally { setBusy(false); }
    };
    const submit = async (form: HTMLFormElement) => {
        const data = new FormData(form);
        const file = data.get('file');
        if (file instanceof File && file.size > MINOR_AUTHORIZATION_MAX_BYTES) { setError('O arquivo precisa ter até 4 MB.'); return; }
        data.set('leadId', leadId);
        if (await run(() => saveGuardianAuthorization(data), 'Autorização registrada.')) form.reset();
    };
    const open = async () => {
        // The window opens on the click; the link arrives after the access is recorded.
        const tab = window.open('', '_blank');
        const result = await getGuardianAuthorizationUrl(leadId);
        if (result.success && tab) { tab.opener = null; tab.location.href = result.value; return; }
        tab?.close();
        if (!result.success) setError(result.error);
    };

    return <section className="space-y-2 border-b border-border py-2.5 ds-type-label" aria-labelledby={`${id}-title`}>
        <div className="flex flex-wrap items-end gap-2">
            <label className="space-y-1">
                <span id={`${id}-title`} className="block text-muted-foreground">Data de nascimento</span>
                <input className={field} type="date" min="1900-01-01" max={today} value={birthDate} disabled={busy} onChange={(event) => setBirthDate(event.target.value)} />
            </label>
            <Button type="button" size="sm" variant="outline" disabled={busy || birthDate === (record?.birthDate ?? '')}
                onClick={() => void run(() => savePatientBirthDate(leadId, birthDate || null), 'Data de nascimento salva.')}>Salvar</Button>
        </div>
        {(minor || authorization) && <div className="space-y-2 rounded-[var(--radius-control)] border border-border p-3">
            <p className="font-medium text-foreground">Autorização do responsável{minor ? ' (menor de 18 anos)' : ''}</p>
            {authorization ? <>
                <p className="text-metadata-ui text-foreground">
                    Assinada por {authorization.guardianName}
                    {authorization.relationship ? ` (${GUARDIAN_RELATIONSHIP_LABELS[authorization.relationship as GuardianRelationship] ?? authorization.relationship})` : ''} em {day(authorization.signedOn)}.
                    Registrada em {new Date(authorization.recordedAt).toLocaleDateString('pt-BR')}.
                </p>
                <div className="flex flex-wrap gap-2">
                    {authorization.hasFile && <Button type="button" size="sm" variant="outline" disabled={busy} onClick={() => void open()}>Ver documento</Button>}
                    <Button type="button" size="sm" variant="outline" className="text-destructive-readable" disabled={busy}
                        onClick={() => { if (window.confirm('Remover a autorização registrada e o documento anexado?')) void run(() => removeGuardianAuthorization(leadId), 'Autorização removida.'); }}>Remover</Button>
                </div>
            </> : <>
                <p role="status" className="text-metadata-ui font-medium text-warning-readable">{MINOR_PENDING_LABEL}. É preciso tê-la por escrito antes do início do atendimento.</p>
                <form className="grid gap-2 sm:grid-cols-2" onSubmit={(event) => { event.preventDefault(); void submit(event.currentTarget); }}>
                    <label className="space-y-1 sm:col-span-2"><span className="text-metadata-ui text-muted-foreground">Quem assinou *</span>
                        <input className={field} name="guardianName" maxLength={200} required disabled={busy} /></label>
                    <label className="space-y-1"><span className="text-metadata-ui text-muted-foreground">Relação</span>
                        <select className={field} name="relationship" defaultValue="" disabled={busy}>
                            <option value="">Não informada</option>
                            {GUARDIAN_RELATIONSHIPS.map((value) => <option key={value} value={value}>{GUARDIAN_RELATIONSHIP_LABELS[value]}</option>)}
                        </select></label>
                    <label className="space-y-1"><span className="text-metadata-ui text-muted-foreground">Assinada em *</span>
                        <input className={field} type="date" name="signedOn" max={today} required disabled={busy} /></label>
                    <label className="space-y-1 sm:col-span-2"><span className="text-metadata-ui text-muted-foreground">Documento assinado (foto ou PDF, até 4 MB)</span>
                        <input className="block w-full text-metadata-ui" type="file" name="file" accept={MINOR_AUTHORIZATION_MIMES.join(',')} disabled={busy} /></label>
                    <div className="sm:col-span-2">
                        <p className="mb-2 text-metadata-ui text-muted-foreground">Registre somente com o documento assinado em mãos.</p>
                        <Button type="submit" size="sm" disabled={busy}>Registrar autorização</Button>
                    </div>
                </form>
            </>}
        </div>}
        {error && <p role="alert" className="text-destructive-readable">{error}</p>}
    </section>;
}
