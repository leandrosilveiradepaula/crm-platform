import { ServiceAgentLlmService } from './ServiceAgentLlmService';
import { blocksExternalAiForOrganization } from './ClinicalAiPolicy';
import { audioExtension } from '@/config/session-notes';

export { audioExtension };

export const OPENAI_TRANSCRIPTION_URL = 'https://api.openai.com/v1/audio/transcriptions';
/** Recommended model first; the second answers when an account does not have the first yet. */
export const TRANSCRIPTION_MODELS = ['gpt-transcribe', 'gpt-4o-transcribe'] as const;

export type TranscriptionResult =
    | { ok: true; text: string }
    | { ok: false; reason: 'no_key' | 'not_openai' | 'failed' | 'clinical_data_policy' };

type Fetcher = typeof fetch;

/**
 * Speech to text with the organization's own OpenAI key (Agente IA →
 * Conexão). Clinical audio is always blocked from external providers because
 * it cannot be reliably de-identified before transcription.
 */
export class TranscriptionService {
    static async transcribe(organizationId: string, audio: Uint8Array, mimeType: string | null, hints: string[] = [], fetcher: Fetcher = fetch, purpose: 'note' | 'message' = 'note'): Promise<TranscriptionResult> {
        if (purpose === 'note' || await blocksExternalAiForOrganization(organizationId)) {
            return { ok: false, reason: 'clinical_data_policy' };
        }
        const key = await ServiceAgentLlmService.openAiKey(organizationId);
        if ('error' in key) return { ok: false, reason: key.error === 'not_openai' ? 'not_openai' : 'no_key' };
        const prompt = [purpose === 'message' ? 'Mensagem de WhatsApp da recepção de uma clínica para uma pessoa, em português do Brasil.' : 'Anotação de um atendimento de psicologia, em português do Brasil.',
            hints.length ? `Nomes que podem aparecer: ${hints.slice(0, 30).join(', ')}.` : ''].filter(Boolean).join(' ');
        for (const model of TRANSCRIPTION_MODELS) {
            const form = new FormData();
            const type = (mimeType || 'audio/ogg').split(';')[0];
            form.append('file', new Blob([audio as unknown as ArrayBuffer], { type }), `${purpose === 'message' ? 'mensagem' : 'anotacao'}.${audioExtension(mimeType)}`);
            form.append('model', model);
            form.append('language', 'pt');
            form.append('response_format', 'json');
            form.append('prompt', prompt);
            let response: Response;
            try {
                response = await fetcher(OPENAI_TRANSCRIPTION_URL, {
                    method: 'POST', headers: { Authorization: `Bearer ${key.apiKey}` }, body: form,
                    signal: AbortSignal.timeout(120_000), cache: 'no-store',
                });
            } catch {
                return { ok: false, reason: 'failed' };
            }
            if (response.ok) {
                const data = await response.json().catch(() => null) as { text?: unknown } | null;
                const text = typeof data?.text === 'string' ? data.text.replace(/\u0000/g, '').trim().slice(0, 20_000) : '';
                return text ? { ok: true, text } : { ok: false, reason: 'failed' };
            }
            // Try the next model only when this one is not available to the account.
            if (response.status !== 404 && response.status !== 400 && response.status !== 403) return { ok: false, reason: 'failed' };
            const payload = await response.json().catch(() => null) as { error?: { code?: unknown; message?: unknown } } | null;
            const about = `${payload?.error?.code ?? ''} ${payload?.error?.message ?? ''}`.toLowerCase();
            if (!about.includes('model')) return { ok: false, reason: 'failed' };
        }
        return { ok: false, reason: 'failed' };
    }
}
