'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { dictateInboxText } from '@/app/(dashboard)/atendimento/actions';

const MAX_SECONDS = 60;

/**
 * "Falar": records the reception's voice (up to one minute), turns it into
 * text and hands it to the message box. The audio stays in memory only.
 */
export function useDictation(onText: (text: string) => void) {
    const [state, setState] = useState<'idle' | 'recording' | 'working'>('idle');
    const recorder = useRef<MediaRecorder | null>(null);
    const timer = useRef<number | null>(null);
    const supported = typeof window !== 'undefined' && typeof window.MediaRecorder !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia);

    const stop = useCallback(() => {
        if (timer.current) window.clearTimeout(timer.current);
        timer.current = null;
        if (recorder.current?.state === 'recording') recorder.current.stop();
    }, []);

    useEffect(() => () => {
        if (timer.current) window.clearTimeout(timer.current);
        if (recorder.current?.state === 'recording') {
            recorder.current.onstop = null;
            recorder.current.stop();
        }
    }, []);

    const start = useCallback(async () => {
        if (!supported || state !== 'idle') return;
        let stream: MediaStream;
        try {
            stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        } catch {
            toast.error('O navegador não deixou usar o microfone. Libere o microfone para este site e tente de novo.');
            return;
        }
        const chunks: Blob[] = [];
        const media = new MediaRecorder(stream);
        recorder.current = media;
        media.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
        media.onstop = async () => {
            stream.getTracks().forEach((track) => track.stop());
            const audio = new Blob(chunks, { type: media.mimeType || 'audio/webm' });
            if (!audio.size) { setState('idle'); return; }
            setState('working');
            const form = new FormData();
            form.append('audio', audio, 'mensagem');
            try {
                const result = await dictateInboxText(form);
                if (result.success) onText(result.data.text);
                else toast.error(result.error);
            } catch {
                toast.error('Não foi possível transformar o áudio em texto agora.');
            } finally {
                setState('idle');
            }
        };
        media.start();
        setState('recording');
        timer.current = window.setTimeout(stop, MAX_SECONDS * 1000);
    }, [supported, state, stop, onText]);

    return { supported, state, start, stop };
}
