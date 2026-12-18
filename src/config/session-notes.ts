/**
 * Anotações de atendimento: the professional sends an audio to the clinic's
 * WhatsApp after a session; the CRM transcribes it and saves the text on the
 * patient's record. Pure helpers: settings, finding the patient from the
 * spoken name or the day's agenda, reading the professional's answer and the
 * messages sent back. The service does the storage and the network.
 */

export const SESSION_NOTES_SETTINGS_KEY = 'session_notes';
export const SESSION_AUDIO_BUCKET = 'session-audio';
export const SESSION_NOTE_LIMITS = {
    /** WhatsApp audio goes up to 16 MB; OpenAI takes up to 25 MB. */
    audioBytes: 16 * 1024 * 1024,
    /** Simulator uploads go through a server action. */
    simulatorBytes: 4 * 1024 * 1024,
    transcript: 20_000,
    options: 9,
    viewers: 50,
} as const;
/** The professional answers which patient within this time; older pending audios are discarded. */
export const SESSION_NOTE_PENDING_HOURS = 72;
/** "CORRIGIR" reopens the last saved note within this time. */
export const SESSION_NOTE_CORRECTION_HOURS = 6;

export interface SessionNotesSettings {
    /** Off: audios of professionals go to the team like any other message. */
    enabled: boolean;
    /** Users who read every note, besides administrators. */
    viewerIds: string[];
    /**
     * The CRM user of each professional (professional id → user id), chosen by
     * an administrator. A professional reads their own notes only through this
     * link: a phone number on a profile is typed by its owner and proves nothing.
     */
    professionalUsers: Record<string, string>;
}

export const DEFAULT_SESSION_NOTES_SETTINGS: SessionNotesSettings = { enabled: true, viewerIds: [], professionalUsers: {} };

const PROFESSIONAL_ID = /^[A-Za-z0-9_-]{1,40}$/;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function sanitizeSessionNotesSettings(input: unknown): SessionNotesSettings {
    const raw = input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : {};
    const viewers = Array.isArray(raw.viewerIds) ? raw.viewerIds.filter((id): id is string => typeof id === 'string' && UUID.test(id)) : [];
    const links = raw.professionalUsers && typeof raw.professionalUsers === 'object' && !Array.isArray(raw.professionalUsers)
        ? Object.entries(raw.professionalUsers as Record<string, unknown>)
            .filter((entry): entry is [string, string] => PROFESSIONAL_ID.test(entry[0]) && typeof entry[1] === 'string' && UUID.test(entry[1]))
            .slice(0, 200)
            .map(([professional, user]) => [professional, user.toLowerCase()] as const)
        : [];
    return {
        enabled: typeof raw.enabled === 'boolean' ? raw.enabled : DEFAULT_SESSION_NOTES_SETTINGS.enabled,
        viewerIds: Array.from(new Set(viewers.map((id) => id.toLowerCase()))).slice(0, SESSION_NOTE_LIMITS.viewers),
        professionalUsers: Object.fromEntries(links),
    };
}

/** Who reads clinical notes: administrators and the listed users read all; a professional linked to the user reads their own. */
export type SessionNoteAccess = { kind: 'all' } | { kind: 'own'; professionalIds: string[] } | { kind: 'none' };

export function sessionNoteAccess(input: { role: string | null; userId: string; settings: SessionNotesSettings;
    professionals: Array<{ id: string }> }): SessionNoteAccess {
    const userId = input.userId.toLowerCase();
    if (input.role === 'admin' || input.settings.viewerIds.includes(userId)) return { kind: 'all' };
    const own = input.professionals.filter((item) => input.settings.professionalUsers[item.id] === userId).map((item) => item.id);
    return own.length ? { kind: 'own', professionalIds: own } : { kind: 'none' };
}

/**
 * Whether this access reaches what is kept on a session of this professional: everything for administrators and
 * listed viewers, only the own professionals' sessions for a linked professional, nothing otherwise.
 */
export function sessionNoteAccessCovers(access: SessionNoteAccess, professionalId: string | null | undefined): boolean {
    if (access.kind === 'all') return true;
    return access.kind === 'own' && typeof professionalId === 'string' && access.professionalIds.includes(professionalId);
}

/** A note as the record shows it: never the storage path. */
export interface SessionNoteView {
    id: string;
    sessionDate: string | null;
    receivedAt: string;
    professionalName: string;
    transcript: string | null;
    transcriptionStatus: string | null;
    hasAudio: boolean;
    simulated: boolean;
}

/** A patient the note may be about: someone the professional sees today, or another patient of theirs. */
export interface SessionNoteCandidate {
    leadId: string;
    name: string;
    /** The appointment today with this professional, when there is one. */
    appointmentId: string | null;
    startsAt: string | null;
}

const CONNECTORS = new Set(['de', 'da', 'do', 'das', 'dos', 'e', 'di', 'du']);

export function nameTokens(value: string): string[] {
    return value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
        .replace(/[^a-z0-9\s]/g, ' ').split(/\s+/).filter((token) => token.length >= 2 && !CONNECTORS.has(token));
}

/** How many words of the patient's name were said; the first name must be among them unless two or more matched. */
function nameScore(spoken: Set<string>, name: string): number {
    const tokens = Array.from(new Set(nameTokens(name)));
    if (!tokens.length) return 0;
    const hits = tokens.filter((token) => token.length >= 3 && spoken.has(token)).length;
    if (!hits) return 0;
    return spoken.has(tokens[0]) || hits >= 2 ? hits : 0;
}

export type PatientMatch =
    | { kind: 'match'; candidate: SessionNoteCandidate; reason: 'name' | 'only_today' }
    | { kind: 'ask'; options: SessionNoteCandidate[] };

/**
 * The patient of a note. Sure only when one name stands out (a patient seen
 * today, or another patient said by full name), or when no name was said and
 * the professional saw a single patient today. Otherwise the professional is
 * asked, with the likely names first and then today's agenda.
 */
export function identifyPatient(transcript: string, candidates: SessionNoteCandidate[]): PatientMatch {
    const spoken = new Set(nameTokens(transcript));
    const today = candidates.filter((item) => item.appointmentId);
    const scored = candidates.map((candidate) => ({ candidate, score: spoken.size ? nameScore(spoken, candidate.name) : 0 }))
        .filter((item) => item.score > 0);
    const options = (first: SessionNoteCandidate[]) => {
        const seen = new Set<string>();
        return [...first, ...today].filter((item) => !seen.has(item.leadId) && seen.add(item.leadId)).slice(0, SESSION_NOTE_LIMITS.options);
    };
    if (scored.length) {
        const best = Math.max(...scored.map((item) => item.score));
        const top = scored.filter((item) => item.score === best).map((item) => item.candidate);
        if (top.length === 1 && (top[0].appointmentId || best >= 2)) return { kind: 'match', candidate: top[0], reason: 'name' };
        return { kind: 'ask', options: options(scored.sort((a, b) => b.score - a.score).map((item) => item.candidate)) };
    }
    if (today.length === 1) return { kind: 'match', candidate: today[0], reason: 'only_today' };
    return { kind: 'ask', options: options([]) };
}

export type ProfessionalAnswer =
    | { kind: 'pick'; candidate: SessionNoteCandidate }
    | { kind: 'discard' }
    | { kind: 'unknown' };

/** The professional's answer to "which patient": a number of the list, a name, or 0 to discard. */
export function readProfessionalAnswer(text: string, options: SessionNoteCandidate[], patients: SessionNoteCandidate[]): ProfessionalAnswer {
    const clean = text.trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
    if (/^(0|descartar|descarta|cancelar|cancela|nenhum|nenhuma)[.!]?$/.test(clean)) return { kind: 'discard' };
    const number = /^(\d{1,2})[.)]?$/.exec(clean);
    if (number) {
        const picked = options[Number(number[1]) - 1];
        return picked ? { kind: 'pick', candidate: picked } : { kind: 'unknown' };
    }
    const spoken = new Set(nameTokens(text));
    if (!spoken.size) return { kind: 'unknown' };
    for (const pool of [options, patients]) {
        const scored = pool.map((candidate) => ({ candidate, score: nameScore(spoken, candidate.name) })).filter((item) => item.score > 0);
        if (!scored.length) continue;
        const best = Math.max(...scored.map((item) => item.score));
        const top = scored.filter((item) => item.score === best);
        if (top.length === 1) return { kind: 'pick', candidate: top[0].candidate };
        return { kind: 'unknown' };
    }
    return { kind: 'unknown' };
}

export const isCorrectionRequest = (text: string) =>
    /^(corrigir|corrige|errado|errei|paciente errado|nao e (ele|ela|esse|essa))[.!]?$/.test(
        text.trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''));

function timeLabel(iso: string | null, timeZone: string): string | null {
    if (!iso) return null;
    const date = new Date(iso);
    if (Number.isNaN(date.getTime())) return null;
    const parts = new Intl.DateTimeFormat('en-US', { hour: 'numeric', minute: '2-digit', hourCycle: 'h23', timeZone }).formatToParts(date);
    const hour = Number(parts.find((part) => part.type === 'hour')?.value);
    const minute = parts.find((part) => part.type === 'minute')?.value ?? '00';
    return `${hour}h${minute === '00' ? '' : minute}`;
}

export function optionsList(options: SessionNoteCandidate[], timeZone: string): string {
    return options.map((item, index) => {
        const time = timeLabel(item.startsAt, timeZone);
        return `${index + 1}. ${item.name}${time ? ` (${time})` : ''}`;
    }).join('\n');
}

export const SESSION_NOTE_TEXTS = {
    received: (name: string) => `Áudio de ${name} recebido como anotação de atendimento. O conteúdo fica só na ficha do paciente, para quem tem permissão.`,
    ask: (options: SessionNoteCandidate[], timeZone: string) => options.length
        ? `Recebi seu áudio. De qual paciente é esta anotação?\n${optionsList(options, timeZone)}\nResponda com o número ou o nome. Responda 0 para descartar.`
        : 'Recebi seu áudio, mas não encontrei pacientes na sua agenda de hoje. Responda com o nome completo do paciente, ou 0 para descartar.',
    askAgain: (options: SessionNoteCandidate[], timeZone: string) => options.length
        ? `Não encontrei esse paciente. Responda com o número da lista ou o nome completo:\n${optionsList(options, timeZone)}\nResponda 0 para descartar.`
        : 'Não encontrei esse paciente entre os seus. Responda com o nome completo, ou 0 para descartar.',
    saved: (patient: string, time: string | null, transcribed: boolean) =>
        `Anotação salva na ficha de ${patient}${time ? ` (consulta das ${time})` : ''}.`
        + (transcribed ? '' : ' Não consegui transcrever o áudio agora; ele ficou guardado na ficha.')
        + ' Se não for esse paciente, responda CORRIGIR.',
    discarded: 'Certo, descartei o áudio. Nada foi salvo.',
    next: 'Agora sobre o próximo áudio:',
} as const;

export { timeLabel as sessionTimeLabel };

const EXTENSIONS: Record<string, string> = {
    'audio/ogg': 'ogg', 'audio/opus': 'ogg', 'audio/mpeg': 'mp3', 'audio/mp3': 'mp3', 'audio/mp4': 'm4a', 'audio/m4a': 'm4a',
    'audio/x-m4a': 'm4a', 'audio/aac': 'm4a', 'audio/wav': 'wav', 'audio/x-wav': 'wav', 'audio/wave': 'wav', 'audio/webm': 'webm',
    'audio/flac': 'flac', 'audio/amr': 'amr',
};

/** File extension OpenAI reads the format from (WhatsApp voice notes are Ogg/Opus). */
export function audioExtension(mimeType: string | null): string {
    const base = (mimeType || '').split(';')[0].trim().toLowerCase();
    return EXTENSIONS[base] || 'ogg';
}
