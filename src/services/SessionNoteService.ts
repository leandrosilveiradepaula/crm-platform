import { createAdminClient } from '@/lib/supabase/admin';
import { samePhone } from '@/lib/phone-match';
import {
    SESSION_AUDIO_BUCKET, SESSION_NOTES_SETTINGS_KEY, SESSION_NOTE_CORRECTION_HOURS, SESSION_NOTE_LIMITS, SESSION_NOTE_PENDING_HOURS, SESSION_NOTE_TEXTS,
    identifyPatient, isCorrectionRequest, readProfessionalAnswer, sanitizeSessionNotesSettings, sessionNoteAccess, sessionTimeLabel,
    type SessionNoteAccess, type SessionNoteCandidate, type SessionNoteView, type SessionNotesSettings,
} from '@/config/session-notes';
import { zonedParts, zonedTimeToUtc, type SchedulingProfessional, type SchedulingSettings } from '@/config/scheduling';
import { SchedulingService } from './SchedulingService';
import { TranscriptionService, audioExtension } from './TranscriptionService';

/** Where the audio comes from: Meta's Cloud API (downloaded with the number's token) or bytes the simulator received. */
export type SessionAudioSource =
    | { kind: 'cloud'; download: () => Promise<{ bytes: Uint8Array; mimeType: string | null } | null> }
    | { kind: 'bytes'; bytes: Uint8Array; mimeType: string | null }
    | { kind: 'none' };

type NoteRow = {
    id: string; lead_id: string | null; conversation_id: string | null; appointment_id: string | null;
    professional_id: string; professional_name: string; status: 'processing' | 'pending' | 'saved' | 'discarded';
    transcript: string | null; transcription_status: string | null; audio_path: string | null; options: unknown;
    session_date: string | null; received_at: string; saved_at: string | null; source: string;
};
const NOTE = 'id,lead_id,conversation_id,appointment_id,professional_id,professional_name,status,transcript,transcription_status,audio_path,options,session_date,received_at,saved_at,source';

/** Sends a WhatsApp message to the professional in their conversation (injected to keep the services apart). */
export type SessionNoticeSender = (organizationId: string, conversationId: string, text: string) => Promise<void>;

const asOptions = (value: unknown): SessionNoteCandidate[] => Array.isArray(value)
    ? value.filter((item): item is SessionNoteCandidate => Boolean(item) && typeof item === 'object' && typeof (item as SessionNoteCandidate).leadId === 'string'
        && typeof (item as SessionNoteCandidate).name === 'string').slice(0, SESSION_NOTE_LIMITS.options)
    : [];

function dayRange(at: number, timeZone: string) {
    const p = zonedParts(at, timeZone);
    const start = zonedTimeToUtc(p.year, p.month, p.day, 0, 0, timeZone);
    const end = zonedTimeToUtc(p.year, p.month, p.day, 23, 59, timeZone) + 60_000;
    return { start, end, date: `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}` };
}

/**
 * Anotações de atendimento. A professional of the Agenda sends an audio to the
 * organization's WhatsApp: the audio is kept in a private bucket, transcribed
 * with the organization's OpenAI key, and saved on the patient's record. The
 * patient comes from the name said in the audio or from the professional's
 * agenda of the day; when unsure, the professional is asked on WhatsApp
 * before anything is saved. Health data: the admin client bypasses RLS, so
 * every statement is keyed by organization and every read checks access.
 */
export type { SessionNoteView };

export class SessionNoteService {
    static async settings(organizationId: string): Promise<SessionNotesSettings> {
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('app_settings').select('value')
            .eq('key', SESSION_NOTES_SETTINGS_KEY).eq('organization_id', organizationId).maybeSingle();
        return sanitizeSessionNotesSettings(error || !data ? null : (data as { value: unknown }).value);
    }

    static async saveSettings(organizationId: string, input: unknown): Promise<{ success: true; value: SessionNotesSettings } | { success: false; error: string }> {
        const value = sanitizeSessionNotesSettings(input);
        const supabase = createAdminClient();
        const linked = Object.values(value.professionalUsers);
        if (value.viewerIds.length || linked.length) {
            // Only active members of the organization can be listed or linked to a professional.
            const ids = [...new Set([...value.viewerIds, ...linked])];
            const { data } = await supabase.from('profiles').select('id').eq('organization_id', organizationId).eq('status', 'active').in('id', ids);
            const members = new Set(((data || []) as { id: string }[]).map((row) => row.id.toLowerCase()));
            value.viewerIds = value.viewerIds.filter((id) => members.has(id));
            value.professionalUsers = Object.fromEntries(Object.entries(value.professionalUsers).filter(([, user]) => members.has(user)));
        }
        const { error } = await supabase.from('app_settings').upsert({
            key: SESSION_NOTES_SETTINGS_KEY, value, organization_id: organizationId, updated_at: new Date().toISOString(),
        }, { onConflict: 'organization_id,key' });
        return error ? { success: false, error: 'Não foi possível salvar as anotações de atendimento.' } : { success: true, value };
    }

    /** The Agenda professional behind this phone, when notes by audio are on. */
    static async professionalFor(organizationId: string, phone: string): Promise<{ professional: SchedulingProfessional; scheduling: SchedulingSettings } | null> {
        const settings = await SessionNoteService.settings(organizationId);
        if (!settings.enabled) return null;
        const scheduling = await SchedulingService.settings(organizationId).catch(() => null);
        const professional = scheduling?.professionals.find((item) => item.phone && samePhone(item.phone, phone)) ?? null;
        return professional && scheduling ? { professional, scheduling } : null;
    }

    /** Who may read notes: administrators, the users listed in the settings, and each professional their own. */
    static async access(organizationId: string, userId: string): Promise<SessionNoteAccess> {
        const supabase = createAdminClient();
        const [{ data: profile }, settings, scheduling] = await Promise.all([
            supabase.from('profiles').select('role,status').eq('id', userId).eq('organization_id', organizationId).maybeSingle(),
            SessionNoteService.settings(organizationId),
            SchedulingService.settings(organizationId).catch(() => null),
        ]);
        const row = profile as { role: string | null; status: string | null } | null;
        if (!row || row.status !== 'active') return { kind: 'none' };
        return sessionNoteAccess({ role: row.role, userId, settings, professionals: scheduling?.professionals ?? [] });
    }

    /**
     * Registers the audio once (Meta may deliver it twice). Returns null for a
     * repeated delivery; the slow part (download, transcription) is `process`.
     */
    static async start(organizationId: string, input: {
        conversationId: string; professional: SchedulingProfessional; messageId: string; receivedAt: string; simulated: boolean;
    }): Promise<string | null> {
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('session_notes').insert([{
            organization_id: organizationId, conversation_id: input.conversationId,
            professional_id: input.professional.id.slice(0, 40), professional_name: input.professional.name.slice(0, 80),
            source: input.simulated ? 'simulator' : 'whatsapp', message_external_id: input.messageId.slice(0, 200),
            status: 'processing', received_at: input.receivedAt,
        }]).select('id').single();
        if (error) {
            if (error.code === '23505') return null;
            throw new Error('Não foi possível registrar o áudio.');
        }
        return (data as { id: string }).id;
    }

    /** Today's patients of the professional first, then everyone they have seen (patients of theirs only). */
    static async candidates(organizationId: string, professionalId: string, timeZone: string, at: number): Promise<SessionNoteCandidate[]> {
        const supabase = createAdminClient();
        const day = dayRange(at, timeZone);
        const { data } = await supabase.from('appointments').select('id,lead_id,starts_at,status')
            .eq('organization_id', organizationId).eq('professional_id', professionalId).not('lead_id', 'is', null)
            .gte('starts_at', new Date(at - 365 * 86_400_000).toISOString()).lt('starts_at', new Date(day.end).toISOString())
            .order('starts_at', { ascending: false }).limit(1000);
        const rows = (data || []) as { id: string; lead_id: string; starts_at: string; status: string }[];
        const leadIds = Array.from(new Set(rows.map((row) => row.lead_id)));
        if (!leadIds.length) return [];
        const { data: leads } = await supabase.from('leads').select('id,contact_name,company')
            .eq('organization_id', organizationId).in('id', leadIds.slice(0, 500));
        const names = new Map(((leads || []) as { id: string; contact_name: string | null; company: string | null }[])
            .map((lead) => [lead.id, (lead.contact_name || lead.company || '').replace(/\s*\(simulado\)$/, '').trim()]));
        const today = rows.filter((row) => row.status === 'confirmed' && Date.parse(row.starts_at) >= day.start && Date.parse(row.starts_at) < day.end)
            .sort((a, b) => Date.parse(a.starts_at) - Date.parse(b.starts_at));
        const out: SessionNoteCandidate[] = [];
        const seen = new Set<string>();
        for (const row of today) {
            const name = names.get(row.lead_id);
            if (!name || seen.has(row.lead_id)) continue;
            seen.add(row.lead_id);
            out.push({ leadId: row.lead_id, name, appointmentId: row.id, startsAt: row.starts_at });
        }
        for (const row of rows) {
            const name = names.get(row.lead_id);
            if (!name || seen.has(row.lead_id)) continue;
            seen.add(row.lead_id);
            out.push({ leadId: row.lead_id, name, appointmentId: null, startsAt: null });
        }
        return out;
    }

    /**
     * Stores the audio, transcribes it and finds the patient: saves the note
     * when sure, otherwise asks the professional. The professional always gets
     * an answer on WhatsApp. `transcript` replaces the transcription
     * (simulator without audio).
     */
    static async process(organizationId: string, noteId: string, audio: SessionAudioSource, send: SessionNoticeSender,
        options: { transcript?: string | null; now?: number } = {}): Promise<'saved' | 'pending' | 'failed'> {
        const supabase = createAdminClient();
        const note = await SessionNoteService.note(organizationId, noteId);
        if (!note || note.status !== 'processing') return 'failed';
        const scheduling = await SchedulingService.settings(organizationId);
        const at = Date.parse(note.received_at) || options.now || Date.now();
        const candidates = await SessionNoteService.candidates(organizationId, note.professional_id, scheduling.timeZone, at);

        let file: { bytes: Uint8Array; mimeType: string | null } | null = null;
        if (audio.kind === 'bytes') file = { bytes: audio.bytes, mimeType: audio.mimeType };
        else if (audio.kind === 'cloud') file = await audio.download().catch(() => null);
        if (file && file.bytes.byteLength > SESSION_NOTE_LIMITS.audioBytes) file = null;

        let audioPath: string | null = null;
        if (file) {
            const path = `${organizationId}/${noteId}.${audioExtension(file.mimeType)}`;
            const stored = await supabase.storage.from(SESSION_AUDIO_BUCKET)
                .upload(path, file.bytes, { contentType: (file.mimeType || 'audio/ogg').split(';')[0], upsert: true });
            if (!stored.error) audioPath = path;
        }

        let transcript: string | null = null;
        let transcriptionStatus: 'done' | 'failed' | 'unavailable' | 'simulated' | 'privacy_blocked' = 'unavailable';
        const typed = options.transcript?.replace(/\u0000/g, '').trim().slice(0, SESSION_NOTE_LIMITS.transcript);
        if (typed) { transcript = typed; transcriptionStatus = 'simulated'; }
        else if (file) {
            const result = await TranscriptionService.transcribe(organizationId, file.bytes, file.mimeType, candidates.slice(0, 30).map((item) => item.name));
            if (result.ok) { transcript = result.text; transcriptionStatus = 'done'; }
            else transcriptionStatus = result.reason === 'clinical_data_policy' ? 'privacy_blocked'
                : result.reason === 'failed' ? 'failed' : 'unavailable';
        }
        await supabase.from('session_notes').update({
            audio_path: audioPath, audio_mime: file?.mimeType?.slice(0, 100) ?? null, transcript, transcription_status: transcriptionStatus,
            updated_at: new Date().toISOString(),
        }).eq('id', noteId).eq('organization_id', organizationId);

        if (!audioPath && !transcript) {
            await SessionNoteService.discard(organizationId, noteId);
            await send(organizationId, note.conversation_id!, 'Não consegui baixar o seu áudio. Pode mandar de novo?');
            return 'failed';
        }

        const match = identifyPatient(transcript || '', candidates);
        if (match.kind === 'match') {
            await SessionNoteService.save(organizationId, noteId, match.candidate, scheduling.timeZone, at);
            await send(organizationId, note.conversation_id!, SESSION_NOTE_TEXTS.saved(match.candidate.name,
                sessionTimeLabel(match.candidate.startsAt, scheduling.timeZone), transcriptionStatus === 'done' || transcriptionStatus === 'simulated',
                transcriptionStatus === 'privacy_blocked'));
            return 'saved';
        }
        const asked = match.options;
        // Another audio is already waiting for its answer: this one is asked about next.
        const waiting = await SessionNoteService.openNotes(organizationId, note.conversation_id);
        await supabase.from('session_notes').update({ status: 'pending', options: asked, updated_at: new Date().toISOString() })
            .eq('id', noteId).eq('organization_id', organizationId);
        if (!waiting.some((item) => item.status === 'pending')) {
            await send(organizationId, note.conversation_id!, SESSION_NOTE_TEXTS.ask(asked, scheduling.timeZone));
        }
        return 'pending';
    }

    /**
     * A text from the professional while an audio waits for its patient, or
     * "CORRIGIR" right after a note was saved. Returns false when the text is
     * not about a note (it then goes to the team as usual).
     */
    static async handleReply(organizationId: string, conversationId: string, text: string, send: SessionNoticeSender, now = Date.now()): Promise<boolean> {
        const supabase = createAdminClient();
        const scheduling = await SchedulingService.settings(organizationId);
        const open = await SessionNoteService.openNotes(organizationId, conversationId);
        const pending = open.filter((item) => item.status === 'pending' && now - Date.parse(item.received_at) < SESSION_NOTE_PENDING_HOURS * 3_600_000);

        if (!pending.length) {
            if (!isCorrectionRequest(text)) return false;
            const { data } = await supabase.from('session_notes').select(NOTE)
                .eq('organization_id', organizationId).eq('conversation_id', conversationId).eq('status', 'saved')
                .gte('saved_at', new Date(now - SESSION_NOTE_CORRECTION_HOURS * 3_600_000).toISOString())
                .order('saved_at', { ascending: false }).limit(1).maybeSingle();
            const last = data as NoteRow | null;
            // Nothing recent to correct: the text goes to the team like any other.
            if (!last) return false;
            const candidates = await SessionNoteService.candidates(organizationId, last.professional_id, scheduling.timeZone, Date.parse(last.received_at) || now);
            const match = identifyPatient(last.transcript || '', candidates);
            const asked = (match.kind === 'ask' ? match.options : [match.candidate, ...candidates.filter((item) => item.appointmentId)])
                .filter((item, index, all) => item.leadId !== last.lead_id && all.findIndex((other) => other.leadId === item.leadId) === index)
                .slice(0, SESSION_NOTE_LIMITS.options);
            await supabase.from('session_notes').update({
                status: 'pending', lead_id: null, appointment_id: null, saved_at: null, options: asked, updated_at: new Date().toISOString(),
            }).eq('id', last.id).eq('organization_id', organizationId);
            await send(organizationId, conversationId, SESSION_NOTE_TEXTS.ask(asked, scheduling.timeZone));
            return true;
        }

        const current = pending[0];
        const options = asOptions(current.options);
        const at = Date.parse(current.received_at) || now;
        const patients = await SessionNoteService.candidates(organizationId, current.professional_id, scheduling.timeZone, at);
        const answer = readProfessionalAnswer(text, options, patients);
        if (answer.kind === 'unknown') {
            await send(organizationId, conversationId, SESSION_NOTE_TEXTS.askAgain(options, scheduling.timeZone));
            return true;
        }
        let reply: string;
        if (answer.kind === 'discard') {
            await SessionNoteService.discard(organizationId, current.id);
            reply = SESSION_NOTE_TEXTS.discarded;
        } else {
            // A name typed by hand may be someone seen today: keep that appointment.
            const known = patients.find((item) => item.leadId === answer.candidate.leadId) ?? answer.candidate;
            await SessionNoteService.save(organizationId, current.id, known, scheduling.timeZone, at);
            const transcribed = current.transcription_status === 'done' || current.transcription_status === 'simulated';
            reply = SESSION_NOTE_TEXTS.saved(known.name, sessionTimeLabel(known.startsAt, scheduling.timeZone), transcribed,
                current.transcription_status === 'privacy_blocked');
        }
        const next = pending[1];
        if (next) {
            const nextOptions = asOptions(next.options);
            reply += `\n\n${SESSION_NOTE_TEXTS.next}\n${SESSION_NOTE_TEXTS.ask(nextOptions, scheduling.timeZone).replace(/^Recebi seu áudio\. /, '')}`;
        }
        await send(organizationId, conversationId, reply);
        return true;
    }

    private static async note(organizationId: string, noteId: string): Promise<NoteRow | null> {
        const supabase = createAdminClient();
        const { data } = await supabase.from('session_notes').select(NOTE).eq('id', noteId).eq('organization_id', organizationId).maybeSingle();
        return (data as NoteRow | null) ?? null;
    }

    private static async openNotes(organizationId: string, conversationId: string | null): Promise<NoteRow[]> {
        if (!conversationId) return [];
        const supabase = createAdminClient();
        const { data } = await supabase.from('session_notes').select(NOTE)
            .eq('organization_id', organizationId).eq('conversation_id', conversationId).in('status', ['processing', 'pending'])
            .order('received_at', { ascending: true }).limit(20);
        return (data || []) as NoteRow[];
    }

    private static async save(organizationId: string, noteId: string, patient: SessionNoteCandidate, timeZone: string, at: number) {
        const supabase = createAdminClient();
        const date = patient.startsAt ? dayRange(Date.parse(patient.startsAt), timeZone).date : dayRange(at, timeZone).date;
        const { error } = await supabase.from('session_notes').update({
            status: 'saved', lead_id: patient.leadId, appointment_id: patient.appointmentId, session_date: date, options: [],
            saved_at: new Date().toISOString(), updated_at: new Date().toISOString(),
        }).eq('id', noteId).eq('organization_id', organizationId);
        if (error) throw new Error('Não foi possível salvar a anotação.');
    }

    /** Discarded audios leave no health data behind: the file and the text go. */
    private static async discard(organizationId: string, noteId: string) {
        const supabase = createAdminClient();
        const note = await SessionNoteService.note(organizationId, noteId);
        if (note?.audio_path) await supabase.storage.from(SESSION_AUDIO_BUCKET).remove([note.audio_path]);
        await supabase.from('session_notes').update({
            status: 'discarded', transcript: null, audio_path: null, options: [], updated_at: new Date().toISOString(),
        }).eq('id', noteId).eq('organization_id', organizationId);
    }

    /** Pending audios nobody answered for days are discarded (daily job). */
    static async discardStale(now = Date.now()): Promise<number> {
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('session_notes').select('id,organization_id')
            .in('status', ['processing', 'pending']).lt('received_at', new Date(now - SESSION_NOTE_PENDING_HOURS * 3_600_000).toISOString()).limit(500);
        if (error) return 0;
        const rows = (data || []) as { id: string; organization_id: string }[];
        for (const row of rows) await SessionNoteService.discard(row.organization_id, row.id).catch(() => undefined);
        return rows.length;
    }

    /** Saved notes of a patient that this access may read, newest session first. */
    static async forLead(organizationId: string, leadId: string, access: SessionNoteAccess): Promise<SessionNoteView[]> {
        if (access.kind === 'none') return [];
        const supabase = createAdminClient();
        let query = supabase.from('session_notes').select(NOTE)
            .eq('organization_id', organizationId).eq('lead_id', leadId).eq('status', 'saved');
        if (access.kind === 'own') query = query.in('professional_id', access.professionalIds);
        const { data, error } = await query.order('session_date', { ascending: false }).order('received_at', { ascending: false }).limit(200);
        if (error) {
            // Before the migration the table does not exist yet: nothing to show.
            if (error.code === '42P01' || error.code === 'PGRST205') return [];
            throw new Error('Não foi possível carregar as anotações.');
        }
        return ((data || []) as NoteRow[]).map((row) => ({
            id: row.id, sessionDate: row.session_date, receivedAt: row.received_at, professionalName: row.professional_name,
            transcript: row.transcript, transcriptionStatus: row.transcription_status, hasAudio: Boolean(row.audio_path), simulated: row.source === 'simulator',
        }));
    }

    /** A short-lived link to the original audio, only for someone who may read the note. */
    static async audioLink(organizationId: string, noteId: string, access: SessionNoteAccess): Promise<string | null> {
        if (access.kind === 'none') return null;
        const note = await SessionNoteService.note(organizationId, noteId);
        if (!note || note.status !== 'saved' || !note.audio_path) return null;
        if (access.kind === 'own' && !access.professionalIds.includes(note.professional_id)) return null;
        const supabase = createAdminClient();
        const { data } = await supabase.storage.from(SESSION_AUDIO_BUCKET).createSignedUrl(note.audio_path, 120);
        return data?.signedUrl ?? null;
    }

    /** LGPD export: the notes of the person (text, date, professional). */
    static async exportForLead(organizationId: string, leadId: string) {
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('session_notes').select('session_date,professional_name,transcript,received_at,audio_path')
            .eq('organization_id', organizationId).eq('lead_id', leadId).eq('status', 'saved').order('received_at', { ascending: true }).limit(5000);
        if (error) return null;
        return ((data || []) as { session_date: string | null; professional_name: string; transcript: string | null; received_at: string; audio_path: string | null }[])
            .map(({ audio_path, ...row }) => ({ ...row, has_audio: Boolean(audio_path) }));
    }

    /** LGPD erase: the audio files go before the rows (the rows go with the lead). */
    static async eraseForLead(organizationId: string, leadId: string) {
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('session_notes').select('id,audio_path').eq('organization_id', organizationId).eq('lead_id', leadId);
        if (error) {
            if (error.code === '42P01' || error.code === 'PGRST205') return; // before the migration there is nothing to erase
            throw new Error('Não foi possível conferir as anotações de atendimento.');
        }
        const paths = ((data || []) as { audio_path: string | null }[]).map((row) => row.audio_path).filter((path): path is string => Boolean(path));
        for (let index = 0; index < paths.length; index += 100) {
            const removed = await supabase.storage.from(SESSION_AUDIO_BUCKET).remove(paths.slice(index, index + 100));
            if (removed.error) throw new Error('Não foi possível excluir os áudios das anotações.');
        }
        const rows = await supabase.from('session_notes').delete().eq('organization_id', organizationId).eq('lead_id', leadId);
        if (rows.error) throw new Error('Não foi possível excluir as anotações de atendimento.');
    }
}
