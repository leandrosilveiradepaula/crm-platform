'use server';

import { requireSessionContext } from '@/lib/auth-server';
import { createAdminClient } from '@/lib/supabase/admin';
import { SessionNoteService, type SessionNoteView } from '@/services/SessionNoteService';

/**
 * Anotações de atendimento on the patient's record. Health data: only
 * administrators, the users listed in Configurações → Agenda → Anotações de
 * atendimento, and each professional (their own notes) read them. Every
 * reading is written to the audit log.
 */

const isId = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f-]{36}$/i.test(value);

async function audit(organizationId: string, userId: string, action: string, details: string) {
    const db = createAdminClient();
    const { error } = await db.from('audit_logs').insert({ user_name: userId, organization_id: organizationId, action, details, category: 'security' });
    // Without the audit record, health data is not shown.
    if (error) throw new Error('AUDIT_UNAVAILABLE');
}

export async function getLeadSessionNotes(leadId: string): Promise<{ allowed: false } | { allowed: true; notes: SessionNoteView[] } | { allowed: true; error: string }> {
    const { userId, organizationId } = await requireSessionContext({ allowOwnAgendaOnly: true });
    if (!isId(leadId)) return { allowed: false };
    const access = await SessionNoteService.access(organizationId, userId).catch(() => ({ kind: 'none' as const }));
    if (access.kind === 'none') return { allowed: false };
    try {
        const notes = await SessionNoteService.forLead(organizationId, leadId, access);
        if (notes.length) await audit(organizationId, userId, 'clinical.session_notes.view', `lead ${leadId}: ${notes.length} anotação(ões)`);
        return { allowed: true, notes };
    } catch {
        return { allowed: true, error: 'Não foi possível carregar as anotações de atendimento.' };
    }
}

export async function getSessionNoteAudio(noteId: string): Promise<{ url: string } | { error: string }> {
    const { userId, organizationId } = await requireSessionContext({ allowOwnAgendaOnly: true });
    if (!isId(noteId)) return { error: 'Anotação inválida.' };
    const access = await SessionNoteService.access(organizationId, userId).catch(() => ({ kind: 'none' as const }));
    try {
        const url = await SessionNoteService.audioLink(organizationId, noteId, access);
        if (!url) return { error: 'Áudio indisponível.' };
        await audit(organizationId, userId, 'clinical.session_notes.audio', `anotação ${noteId}`);
        return { url };
    } catch {
        return { error: 'Não foi possível abrir o áudio.' };
    }
}
