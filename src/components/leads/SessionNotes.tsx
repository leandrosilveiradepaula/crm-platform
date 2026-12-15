'use client';

import { useEffect, useState } from 'react';
import { FlaskConical, Loader2, Lock, Mic, NotebookPen } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { getLeadSessionNotes, getSessionNoteAudio } from '@/app/(dashboard)/leads/session-note-actions';
import type { SessionNoteView } from '@/config/session-notes';

const dateLabel = (note: SessionNoteView) => {
    const value = note.sessionDate ? new Date(`${note.sessionDate}T12:00:00Z`) : new Date(note.receivedAt);
    return Number.isNaN(value.getTime()) ? '' : new Intl.DateTimeFormat('pt-BR', { day: '2-digit', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(value);
};

const TRANSCRIPTION_NOTES: Record<string, string> = {
    failed: 'Não foi possível transcrever este áudio. Ouça o original.',
    unavailable: 'Sem transcrição: a transcrição usa a chave da OpenAI em Agente IA → Conexão.',
    privacy_blocked: 'A transcrição por IA externa está desativada para proteger os dados de saúde. Ouça o áudio original.',
};

/**
 * Anotações de atendimento of the patient: what the professional dictated on
 * WhatsApp after the session, with the original audio. Shows nothing to
 * people without access (health data).
 */
export function SessionNotes({ leadId }: { leadId: string }) {
    const [state, setState] = useState<{ key: string; notes: SessionNoteView[] | null; error: string | null; allowed: boolean } | null>(null);
    const [audio, setAudio] = useState<Record<string, string>>({});
    const [opening, setOpening] = useState<string | null>(null);

    useEffect(() => {
        let alive = true;
        getLeadSessionNotes(leadId)
            .then((result) => {
                if (!alive) return;
                if (!result.allowed) setState({ key: leadId, notes: null, error: null, allowed: false });
                else if ('error' in result) setState({ key: leadId, notes: null, error: result.error, allowed: true });
                else setState({ key: leadId, notes: result.notes, error: null, allowed: true });
            })
            .catch(() => { if (alive) setState({ key: leadId, notes: null, error: null, allowed: false }); });
        return () => { alive = false; };
    }, [leadId]);

    const current = state?.key === leadId ? state : null;
    if (!current?.allowed) return null;

    const listen = async (noteId: string) => {
        setOpening(noteId);
        const result = await getSessionNoteAudio(noteId).catch(() => ({ error: 'Não foi possível abrir o áudio.' }));
        setOpening(null);
        if ('error' in result) { toast.error(result.error); return; }
        setAudio((previous) => ({ ...previous, [noteId]: result.url }));
    };

    return (
        <section aria-labelledby={`session-notes-${leadId}`} className="space-y-2" data-qa-region="session-notes">
            <div className="flex items-center justify-between gap-2">
                <h3 id={`session-notes-${leadId}`} className="flex items-center gap-1.5 ds-type-body font-semibold text-foreground">
                    <NotebookPen aria-hidden="true" className="size-4 text-muted-foreground" /> Anotações de atendimento
                </h3>
                <span className="flex items-center gap-1 ds-type-label text-muted-foreground"><Lock aria-hidden="true" className="size-3" /> Restrito</span>
            </div>
            {current.error && <p role="alert" className="ds-type-label text-destructive">{current.error}</p>}
            {current.notes && !current.notes.length && (
                <p className="rounded-[var(--radius-control)] border border-dashed border-border p-3 ds-type-label text-muted-foreground">
                    Nenhuma anotação ainda. Depois do atendimento, o profissional manda um áudio para o WhatsApp da clínica e o texto aparece aqui.
                </p>
            )}
            {!current.notes && !current.error && <p role="status" className="ds-type-label text-muted-foreground">Carregando…</p>}
            {current.notes && current.notes.length > 0 && (
                <ol className="space-y-2">
                    {current.notes.map((note) => (
                        <li key={note.id} className="space-y-2 rounded-[var(--radius-control)] border border-border bg-surface-subtle p-3">
                            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 ds-type-label text-muted-foreground">
                                <span className="font-semibold text-foreground">{dateLabel(note)}</span>
                                <span aria-hidden="true">·</span>
                                <span>{note.professionalName}</span>
                                {note.simulated && <span className="inline-flex items-center gap-1 text-warning-readable"><FlaskConical aria-hidden="true" className="size-3" /> Simulado</span>}
                            </p>
                            {note.transcript
                                ? <p className="whitespace-pre-line ds-type-body text-foreground [overflow-wrap:anywhere]">{note.transcript}</p>
                                : <p className="ds-type-label text-muted-foreground">{TRANSCRIPTION_NOTES[note.transcriptionStatus || ''] || 'Sem texto.'}</p>}
                            {note.hasAudio && (audio[note.id]
                                ? <audio controls autoPlay src={audio[note.id]} className="h-9 w-full" aria-label={`Áudio original de ${note.professionalName}`} />
                                : (
                                    <Button type="button" variant="outline" size="sm" onClick={() => void listen(note.id)} disabled={opening === note.id}>
                                        {opening === note.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mic className="h-4 w-4" />} Ouvir áudio original
                                    </Button>
                                ))}
                        </li>
                    ))}
                </ol>
            )}
        </section>
    );
}
