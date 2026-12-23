import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
    SESSION_NOTE_TEXTS, audioExtension, identifyPatient, isCorrectionRequest, nameTokens, readProfessionalAnswer, sanitizeSessionNotesSettings, sessionNoteAccess,
    type SessionNoteCandidate,
} from '../src/config/session-notes';
import { parseWhatsAppWebhook } from '../src/config/whatsapp';
import { samePhone } from '../src/lib/phone-match';


const today = (leadId: string, name: string, hour: number): SessionNoteCandidate =>
    ({ leadId, name, appointmentId: `appt-${leadId}`, startsAt: `2026-12-03T${String(hour + 3).padStart(2, '0')}:00:00Z` });
const other = (leadId: string, name: string): SessionNoteCandidate => ({ leadId, name, appointmentId: null, startsAt: null });

const ana = today('a', 'Ana Souza', 9);
const bruno = today('b', 'Bruno Lima', 10);
const anaPaula = other('c', 'Ana Paula Ribeiro');
const carla = other('d', 'Carla Mendes');

describe('Anotações de atendimento: who is the patient', () => {
    it('reads names without accents or connectors', () => {
        expect(nameTokens('João da Conceição')).toEqual(['joao', 'conceicao']);
    });

    it('saves for the patient of today whose name was said', () => {
        const match = identifyPatient('Atendi hoje o Bruno, ele chegou mais calmo.', [ana, bruno, anaPaula, carla]);
        expect(match).toEqual({ kind: 'match', candidate: bruno, reason: 'name' });
    });

    it('saves for another patient of the professional only by full name', () => {
        expect(identifyPatient('Sessão da Carla Mendes, semana difícil.', [ana, bruno, carla])).toMatchObject({ kind: 'match', candidate: carla });
        // Only the first name of someone not seen today: asks first.
        const asked = identifyPatient('A Carla faltou à tarefa de casa.', [ana, bruno, carla]);
        expect(asked.kind).toBe('ask');
        if (asked.kind === 'ask') expect(asked.options.map((item) => item.leadId)).toEqual(['d', 'a', 'b']);
    });

    it('asks when two patients share the name that was said', () => {
        const asked = identifyPatient('A Ana relatou melhora no sono.', [ana, bruno, anaPaula]);
        expect(asked.kind).toBe('ask');
        if (asked.kind === 'ask') expect(asked.options.map((item) => item.leadId)).toEqual(['a', 'c', 'b']);
        // The surname settles it.
        expect(identifyPatient('A Ana Souza relatou melhora no sono.', [ana, bruno, anaPaula])).toMatchObject({ kind: 'match', candidate: ana });
    });

    it('uses the agenda of the day when no name was said', () => {
        expect(identifyPatient('Paciente relatou melhora.', [ana, carla])).toEqual({ kind: 'match', candidate: ana, reason: 'only_today' });
        expect(identifyPatient('', [ana, bruno])).toEqual({ kind: 'ask', options: [ana, bruno] });
        expect(identifyPatient('', [carla])).toEqual({ kind: 'ask', options: [] });
    });

    it('reads the professional answer: number, name or discard', () => {
        const options = [ana, anaPaula, bruno];
        expect(readProfessionalAnswer('2', options, [ana, bruno, anaPaula, carla])).toEqual({ kind: 'pick', candidate: anaPaula });
        expect(readProfessionalAnswer('4', options, [])).toEqual({ kind: 'unknown' });
        expect(readProfessionalAnswer('bruno', options, [])).toEqual({ kind: 'pick', candidate: bruno });
        expect(readProfessionalAnswer('Ana', options, [])).toEqual({ kind: 'unknown' });
        expect(readProfessionalAnswer('Carla Mendes', options, [ana, carla])).toEqual({ kind: 'pick', candidate: carla });
        expect(readProfessionalAnswer('0', options, [])).toEqual({ kind: 'discard' });
        expect(readProfessionalAnswer('Cancelar', options, [])).toEqual({ kind: 'discard' });
        expect(isCorrectionRequest('CORRIGIR')).toBe(true);
        expect(isCorrectionRequest('não é ela')).toBe(true);
        expect(isCorrectionRequest('corrigir a dose')).toBe(false);
    });

    it('lists the options with the time of the session', () => {
        const text = SESSION_NOTE_TEXTS.ask([ana, carla], 'America/Sao_Paulo');
        expect(text).toContain('1. Ana Souza (9h)');
        expect(text).toContain('2. Carla Mendes\n');
        expect(text).toContain('Responda 0 para descartar.');
        expect(SESSION_NOTE_TEXTS.saved('Ana Souza', '9h', false)).toContain('Não consegui transcrever');
    });
});

describe('Anotações de atendimento: access and settings', () => {
    const settings = sanitizeSessionNotesSettings({
        viewerIds: ['11111111-1111-4111-8111-111111111111', 'x', 7],
        professionalUsers: { p1: '33333333-3333-4333-8333-333333333333', p2: 'not-a-user', 'bad id!': '44444444-4444-4444-8444-444444444444' },
    });
    const professionals = [{ id: 'p1' }, { id: 'p2' }];

    it('is on by default and keeps only user ids', () => {
        expect(sanitizeSessionNotesSettings(null)).toEqual({ enabled: true, viewerIds: [], professionalUsers: {} });
        expect(settings.viewerIds).toEqual(['11111111-1111-4111-8111-111111111111']);
        expect(settings.professionalUsers).toEqual({ p1: '33333333-3333-4333-8333-333333333333' });
    });

    it('lets administrators and listed users read all, linked professionals their own, and nobody else', () => {
        const base = { settings, professionals };
        expect(sessionNoteAccess({ ...base, role: 'admin', userId: '22222222-2222-4222-8222-222222222222' })).toEqual({ kind: 'all' });
        expect(sessionNoteAccess({ ...base, role: 'vendedor', userId: '11111111-1111-4111-8111-111111111111' })).toEqual({ kind: 'all' });
        expect(sessionNoteAccess({ ...base, role: 'manager', userId: '33333333-3333-4333-8333-333333333333' }))
            .toEqual({ kind: 'own', professionalIds: ['p1'] });
        expect(sessionNoteAccess({ ...base, role: 'manager', userId: '55555555-5555-4555-8555-555555555555' })).toEqual({ kind: 'none' });
    });

    it('never grants access from a phone number typed on a profile', () => {
        const unlinked = sanitizeSessionNotesSettings({});
        expect(sessionNoteAccess({ settings: unlinked, professionals, role: 'vendedor', userId: '33333333-3333-4333-8333-333333333333' })).toEqual({ kind: 'none' });
    });
});

describe('Anotações de atendimento: WhatsApp and storage', () => {
    it('keeps the media id of an audio from the webhook', () => {
        const [delivery] = parseWhatsAppWebhook({
            object: 'whatsapp_business_account',
            entry: [{ changes: [{ field: 'messages', value: {
                metadata: { phone_number_id: '123456' },
                messages: [{ from: '5511988887777', id: 'wamid.1', timestamp: '1764763200', type: 'audio', audio: { id: '987654', mime_type: 'audio/ogg; codecs=opus', voice: true } }],
            } }] }],
        });
        expect(delivery.inbound[0]).toMatchObject({ text: '[Áudio]', media: { kind: 'audio', id: '987654', mimeType: 'audio/ogg; codecs=opus' } });
        expect(audioExtension('audio/ogg; codecs=opus')).toBe('ogg');
        expect(audioExtension('audio/webm')).toBe('webm');
    });

    it('routes a professional audio to a note before the team path, and answers the professional', () => {
        const whatsapp = readFileSync('src/services/WhatsAppService.ts', 'utf8');
        const audio = whatsapp.indexOf("inbound.media?.kind === 'audio'");
        expect(audio).toBeGreaterThan(-1);
        expect(audio).toBeLessThan(whatsapp.indexOf('ServiceFlowService.teamMemberFor'));
        expect(whatsapp).toContain('SessionNoteService.handleReply(');
        // The conversation never shows the content: it goes to the record.
        expect(whatsapp).toContain('SESSION_NOTE_TEXTS.received(professional.name)');
        const webhook = readFileSync('src/app/api/webhooks/whatsapp/route.ts', 'utf8');
        expect(webhook).toContain('WhatsAppService.processSessionNote(');
    });

    it('keeps notes server-only with a private audio bucket, and keeps them when the patient is erased (LGPD)', () => {
        const sql = readFileSync('supabase/migrations/20261213000000_platform_session_notes.sql', 'utf8');
        expect(sql).toContain('ENABLE ROW LEVEL SECURITY');
        expect(sql).toContain('REVOKE ALL ON TABLE public.session_notes FROM authenticated');
        expect(sql).toContain("VALUES ('session-audio', 'session-audio', false)");
        expect(sql).toContain('REFERENCES public.leads(id) ON DELETE CASCADE');
        const actions = readFileSync('src/app/(dashboard)/leads/actions.ts', 'utf8');
        // The clinical record is kept with the anonymized patient row.
        expect(actions).toContain('LeadService.eraseLeadData(organizationId, id, userId)');
        expect(actions).not.toContain('SessionNoteService.eraseForLead');
        const reading = readFileSync('src/app/(dashboard)/leads/session-note-actions.ts', 'utf8');
        expect(reading).toContain("'clinical.session_notes.view'");
        expect(reading).toContain("access.kind === 'none'");
    });
});

describe('therapist patient history', () => {
    it('limits the history to the professionals the user may open and audits the reading', () => {
        const source = readFileSync('src/app/(dashboard)/minha-agenda/actions.ts', 'utf8');
        const body = source.slice(source.indexOf('export async function getMyPatientHistory'));
        expect(body).toContain('allowed.visible.map');
        expect(body).toContain(".in('professional_id', professionalIds)");
        expect(body).toContain('Este paciente não está na sua agenda.');
        expect(body).toContain("action: 'clinical.patient.view'");
        expect(readFileSync('src/components/agenda/MyAgendaView.tsx', 'utf8')).toContain('<MyPatientHistory leadId={item.leadId} />');
    });
});
