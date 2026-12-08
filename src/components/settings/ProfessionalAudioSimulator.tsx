'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { Loader2, Mic, NotebookPen, Send, Square, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { ThemeSelect } from '@/components/ui/theme/ThemeComponents';
import { getSimulatorProfessionals, simulateProfessionalAudio } from '@/app/(dashboard)/settings/channel-actions';

const labelClass = 'text-muted-foreground text-metadata-ui font-semibold tracking-normal';
const MAX_BYTES = 4 * 1024 * 1024;

const OUTCOME_TEXT: Record<string, string> = {
    saved: 'A anotação foi salva na ficha do paciente e o profissional recebeu a confirmação.',
    pending: 'O CRM perguntou ao profissional de qual paciente é o áudio. Responda como o profissional na conversa dele.',
    failed: 'O áudio não pôde ser usado. Veja a conversa do profissional.',
    duplicate: 'Este áudio já tinha sido recebido.',
};

/**
 * Simulator: a professional sends the audio of a session to the clinic's
 * WhatsApp. Record with the microphone, pick a file, or type what would be
 * said (then there is no transcription). Nothing leaves the CRM except the
 * audio to OpenAI, with the clinic's own key, for the transcription.
 */
export function ProfessionalAudioSimulator() {
    const [professionals, setProfessionals] = useState<Array<{ id: string; name: string }> | null>(null);
    const [professionalId, setProfessionalId] = useState('');
    const [audio, setAudio] = useState<{ blob: Blob; name: string; url: string } | null>(null);
    const [spoken, setSpoken] = useState('Atendi hoje a Ana Souza. Ela relatou melhora no sono e menos ansiedade no trabalho. Seguimos com as técnicas de respiração.');
    const [recording, setRecording] = useState(false);
    const [busy, setBusy] = useState(false);
    const [last, setLast] = useState<{ outcome: string } | null>(null);
    const recorder = useRef<MediaRecorder | null>(null);
    const chunks = useRef<Blob[]>([]);

    useEffect(() => {
        let alive = true;
        getSimulatorProfessionals()
            .then((list) => { if (alive) { setProfessionals(list); setProfessionalId((current) => current || list[0]?.id || ''); } })
            .catch(() => { if (alive) setProfessionals([]); });
        return () => { alive = false; };
    }, []);
    useEffect(() => () => { if (audio) URL.revokeObjectURL(audio.url); }, [audio]);

    const takeBlob = (blob: Blob, name: string) => {
        if (blob.size > MAX_BYTES) { toast.error('Use um áudio de até 4 MB (cerca de 4 minutos).'); return; }
        setAudio({ blob, name, url: URL.createObjectURL(blob) });
    };

    const startRecording = async () => {
        if (typeof window === 'undefined' || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
            toast.error('Este navegador não grava áudio. Envie um arquivo.');
            return;
        }
        try {
            const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            const type = ['audio/ogg;codecs=opus', 'audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'].find((item) => MediaRecorder.isTypeSupported(item));
            const next = new MediaRecorder(stream, type ? { mimeType: type } : undefined);
            chunks.current = [];
            next.ondataavailable = (event) => { if (event.data.size) chunks.current.push(event.data); };
            next.onstop = () => {
                stream.getTracks().forEach((track) => track.stop());
                const blob = new Blob(chunks.current, { type: (next.mimeType || 'audio/webm').split(';')[0] });
                takeBlob(blob, `gravacao.${blob.type.includes('ogg') ? 'ogg' : blob.type.includes('mp4') ? 'm4a' : 'webm'}`);
                setRecording(false);
            };
            recorder.current = next;
            next.start();
            setRecording(true);
        } catch {
            toast.error('Sem acesso ao microfone. Permita o microfone ou envie um arquivo.');
        }
    };

    const send = async () => {
        if (!professionalId) return;
        setBusy(true);
        try {
            const form = new FormData();
            form.set('professionalId', professionalId);
            if (audio) form.set('audio', new File([audio.blob], audio.name, { type: audio.blob.type || 'audio/webm' }));
            else form.set('transcript', spoken);
            const result = await simulateProfessionalAudio(form);
            if (!result.success) { toast.error(result.error); return; }
            setLast(result.value);
            toast.success('Áudio simulado recebido.');
        } catch {
            toast.error('Você não tem permissão para usar o simulador.');
        } finally { setBusy(false); }
    };

    return (
        <section aria-labelledby="sim-audio-title" data-qa-channel="sim-audio" className="space-y-4 rounded-[var(--radius-panel)] border border-border bg-surface-raised p-4">
            <div className="flex items-start gap-3">
                <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary"><NotebookPen className="h-4 w-4" /></span>
                <div className="min-w-0">
                    <h4 id="sim-audio-title" className="ds-type-body font-semibold text-foreground">Simular áudio de um profissional</h4>
                    <p className="text-metadata-ui text-muted-foreground">
                        Teste a anotação de atendimento sem o número oficial: o profissional manda um áudio contando o atendimento, o CRM transcreve,
                        encontra o paciente e salva na ficha. Grave pelo microfone, envie um arquivo ou só escreva o que seria falado.
                    </p>
                </div>
            </div>
            {professionals && !professionals.length ? (
                <p role="status" className="rounded-[var(--radius-control)] border border-border bg-surface-subtle p-3 text-metadata-ui text-foreground">
                    Cadastre o WhatsApp de um profissional em <Link href="/settings?tab=scheduling&area=professionals" className="font-medium text-primary underline-offset-4 hover:underline">Configurações → Agenda → Profissionais</Link> para simular.
                </p>
            ) : (
                <>
                    <div className="grid grid-cols-1 gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
                        <div className="space-y-2">
                            <Label htmlFor="sim-audio-professional" className={labelClass}>Profissional</Label>
                            <ThemeSelect id="sim-audio-professional" value={professionalId} onChange={(event) => setProfessionalId(event.target.value)} className="h-10 w-full" disabled={!professionals}>
                                {(professionals ?? []).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
                            </ThemeSelect>
                        </div>
                        <div className="space-y-2">
                            <p className={labelClass}>Áudio</p>
                            {audio ? (
                                <div className="flex items-center gap-2">
                                    <audio controls src={audio.url} className="h-9 min-w-0 flex-1" aria-label="Áudio a enviar" />
                                    <Button type="button" variant="ghost" size="icon" aria-label="Remover o áudio" onClick={() => setAudio(null)}><Trash2 className="h-4 w-4" /></Button>
                                </div>
                            ) : (
                                <div className="flex flex-wrap items-center gap-2">
                                    {recording
                                        ? <Button type="button" variant="destructive" onClick={() => recorder.current?.stop()}><Square className="h-4 w-4" /> Parar gravação</Button>
                                        : <Button type="button" variant="outline" onClick={() => void startRecording()}><Mic className="h-4 w-4" /> Gravar</Button>}
                                    <label className="cursor-pointer rounded-[var(--radius-control)] border border-border px-3 py-2 ds-type-body text-foreground hover:bg-surface-subtle focus-within:ring-[3px] focus-within:ring-ring/50">
                                        Enviar arquivo
                                        <input type="file" accept="audio/*" className="sr-only"
                                            onChange={(event) => { const file = event.target.files?.[0]; if (file) takeBlob(file, file.name); event.target.value = ''; }} />
                                    </label>
                                </div>
                            )}
                        </div>
                    </div>
                    {!audio && (
                        <div className="space-y-2">
                            <Label htmlFor="sim-audio-text" className={labelClass}>Ou escreva o que o profissional falaria (sem transcrição)</Label>
                            <Textarea id="sim-audio-text" rows={3} value={spoken} maxLength={4000} onChange={(event) => setSpoken(event.target.value)} />
                        </div>
                    )}
                    <div className="flex flex-col gap-3 rounded-[var(--radius-control)] border border-border bg-card p-3 sm:flex-row sm:items-center sm:justify-between">
                        <p role="status" className="ds-type-body text-foreground">
                            {last
                                ? <>{OUTCOME_TEXT[last.outcome] ?? ''} <Link href="/atendimento" className="font-medium text-primary underline-offset-4 hover:underline">Abrir a central</Link></>
                                : 'O áudio real é transcrito com a chave da OpenAI salva em Agente IA → Conexão. A conversa do profissional aparece na fila Equipe.'}
                        </p>
                        <Button type="button" disabled={busy || recording || !professionalId || (!audio && !spoken.trim())} onClick={() => void send()}>
                            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />} Enviar áudio
                        </Button>
                    </div>
                </>
            )}
        </section>
    );
}
