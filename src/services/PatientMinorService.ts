import { randomUUID } from 'node:crypto';
import { createAdminClient } from '@/lib/supabase/admin';
import { GUARDIAN_RELATIONSHIPS } from '@/config/financial-guardian';
import {
    MINOR_AUTHORIZATION_MAX_BYTES, MINOR_AUTHORIZATION_MIMES, calendarDay, isMinorOn, validBirthDate, type PatientMinorRecord,
} from '@/config/patient-minor';
import { sniffMime } from './PixReceiptService';

const BUCKET = 'patient-consents';
const COLUMNS = 'lead_id,birth_date,guardian_name,guardian_relationship,signed_on,authorized_at,storage_path';
const CHUNK = 200;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface Row {
    lead_id: string; birth_date: string; guardian_name: string | null; guardian_relationship: string | null;
    signed_on: string | null; authorized_at: string | null; storage_path: string | null;
}

export interface GuardianAuthorizationInput { guardianName: unknown; relationship: unknown; signedOn: unknown; file: Uint8Array | null }

const view = (row: Row): PatientMinorRecord => ({
    birthDate: row.birth_date,
    authorization: row.authorized_at && row.guardian_name && row.signed_on ? {
        guardianName: row.guardian_name, relationship: row.guardian_relationship, signedOn: row.signed_on,
        recordedAt: row.authorized_at, hasFile: Boolean(row.storage_path),
    } : null,
});
const extension = (mime: string) => mime === 'image/jpeg' ? 'jpg' : mime === 'image/png' ? 'png' : 'pdf';

/** Birth date and guardian authorization of a patient. Server-only; callers check the permission. */
export class PatientMinorService {
    private static async row(organizationId: string, leadId: string): Promise<Row | null> {
        const { data, error } = await createAdminClient().from('patient_minor_records').select(COLUMNS)
            .eq('organization_id', organizationId).eq('lead_id', leadId).maybeSingle();
        if (error) throw new Error('Não foi possível carregar os dados do paciente.');
        return (data as Row | null) ?? null;
    }

    private static async audit(organizationId: string, userId: string, leadId: string, action: 'saved' | 'removed' | 'view', what: string) {
        const { error } = await createAdminClient().from('audit_logs').insert({
            user_name: userId, organization_id: organizationId, action: `clinical.guardian_authorization.${action}`,
            details: `lead ${leadId}: ${what}`, category: 'security',
        });
        if (error) throw new Error('Não foi possível registrar o acesso; tente de novo.');
    }

    static async get(organizationId: string, leadId: string): Promise<PatientMinorRecord | null> {
        const row = await PatientMinorService.row(organizationId, leadId);
        return row ? view(row) : null;
    }

    static async saveBirthDate(organizationId: string, userId: string, leadId: string, value: unknown, today: string): Promise<void> {
        const supabase = createAdminClient();
        if (value === null || value === '') {
            if ((await PatientMinorService.row(organizationId, leadId))?.authorized_at) throw new Error('Remova antes a autorização registrada.');
            const { error } = await supabase.from('patient_minor_records').delete().eq('organization_id', organizationId).eq('lead_id', leadId);
            if (error) throw new Error('Não foi possível apagar a data de nascimento.');
            return;
        }
        const birthDate = validBirthDate(value, today);
        if (!birthDate) throw new Error('Confira a data de nascimento.');
        const { error } = await supabase.from('patient_minor_records').upsert({
            organization_id: organizationId, lead_id: leadId, birth_date: birthDate, updated_by: userId, updated_at: new Date().toISOString(),
        }, { onConflict: 'organization_id,lead_id' });
        if (error) throw new Error('Não foi possível salvar a data de nascimento.');
    }

    static async saveAuthorization(organizationId: string, userId: string, leadId: string, input: GuardianAuthorizationInput, today: string): Promise<void> {
        const name = typeof input.guardianName === 'string' ? input.guardianName.replace(/\s+/g, ' ').trim().slice(0, 200) : '';
        if (!name) throw new Error('Informe o nome do responsável que assinou.');
        const relationship = typeof input.relationship === 'string' && (GUARDIAN_RELATIONSHIPS as readonly string[]).includes(input.relationship)
            ? input.relationship : null;
        const signedOn = calendarDay(input.signedOn);
        if (!signedOn || signedOn > today) throw new Error('Confira a data da assinatura.');
        const current = await PatientMinorService.row(organizationId, leadId);
        if (!current) throw new Error('Salve antes a data de nascimento.');

        let file: { path: string; mime: string; size: number; bytes: Uint8Array } | null = null;
        if (input.file) {
            if (!input.file.byteLength || input.file.byteLength > MINOR_AUTHORIZATION_MAX_BYTES) throw new Error('O arquivo precisa ter até 4 MB.');
            const mime = sniffMime(input.file);
            if (!mime || !(MINOR_AUTHORIZATION_MIMES as readonly string[]).includes(mime)) throw new Error('Envie uma foto (JPG ou PNG) ou um PDF.');
            file = { path: `${organizationId}/${leadId}/${randomUUID()}.${extension(mime)}`, mime, size: input.file.byteLength, bytes: input.file };
        }
        await PatientMinorService.audit(organizationId, userId, leadId, 'saved', 'autorização do responsável registrada');
        const supabase = createAdminClient();
        if (file) {
            const stored = await supabase.storage.from(BUCKET).upload(file.path, file.bytes, { contentType: file.mime, upsert: false });
            if (stored.error) throw new Error('Não foi possível guardar o arquivo.');
        }
        const now = new Date().toISOString();
        const { error } = await supabase.from('patient_minor_records').update({
            guardian_name: name, guardian_relationship: relationship, signed_on: signedOn, authorized_by: userId, authorized_at: now,
            storage_path: file?.path ?? null, mime_type: file?.mime ?? null, file_size: file?.size ?? null, updated_by: userId, updated_at: now,
        }).eq('organization_id', organizationId).eq('lead_id', leadId);
        if (error) {
            if (file) await supabase.storage.from(BUCKET).remove([file.path]);
            throw new Error('Não foi possível registrar a autorização.');
        }
        // The previous document is replaced by the new record.
        if (current.storage_path) await supabase.storage.from(BUCKET).remove([current.storage_path]);
    }

    static async removeAuthorization(organizationId: string, userId: string, leadId: string): Promise<void> {
        const current = await PatientMinorService.row(organizationId, leadId);
        if (!current?.authorized_at) return;
        await PatientMinorService.audit(organizationId, userId, leadId, 'removed', 'autorização do responsável removida');
        const supabase = createAdminClient();
        if (current.storage_path) {
            const removed = await supabase.storage.from(BUCKET).remove([current.storage_path]);
            if (removed.error) throw new Error('Não foi possível apagar o arquivo.');
        }
        const { error } = await supabase.from('patient_minor_records').update({
            guardian_name: null, guardian_relationship: null, signed_on: null, authorized_by: null, authorized_at: null,
            storage_path: null, mime_type: null, file_size: null, updated_by: userId, updated_at: new Date().toISOString(),
        }).eq('organization_id', organizationId).eq('lead_id', leadId);
        if (error) throw new Error('Não foi possível remover a autorização.');
    }

    /** Short signed link to the document (90 s); the opening is recorded first. */
    static async signedUrl(organizationId: string, userId: string, leadId: string): Promise<string | null> {
        const current = await PatientMinorService.row(organizationId, leadId);
        if (!current?.storage_path?.startsWith(`${organizationId}/`)) return null;
        await PatientMinorService.audit(organizationId, userId, leadId, 'view', 'documento da autorização aberto');
        const { data, error } = await createAdminClient().storage.from(BUCKET).createSignedUrl(current.storage_path, 90);
        return error || !data?.signedUrl ? null : data.signedUrl;
    }

    /**
     * Which of these sessions are of a minor without authorization. Keys are the caller's (appointment id).
     * A failed read throws: a warning must not disappear silently.
     */
    static async pendingSessions(organizationId: string, sessions: ReadonlyArray<{ key: string; leadId: string | null; day: string }>): Promise<Set<string>> {
        const ids = [...new Set(sessions.map((item) => item.leadId).filter((id): id is string => Boolean(id && UUID.test(id))))];
        const births = new Map<string, string>();
        for (let from = 0; from < ids.length; from += CHUNK) {
            const { data, error } = await createAdminClient().from('patient_minor_records').select('lead_id,birth_date')
                .eq('organization_id', organizationId).in('lead_id', ids.slice(from, from + CHUNK)).is('authorized_at', null);
            if (error) throw new Error('Não foi possível conferir as autorizações de menores.');
            for (const row of (data || []) as Array<{ lead_id: string; birth_date: string }>) births.set(row.lead_id, row.birth_date);
        }
        return new Set(sessions.filter((item) => {
            const birth = item.leadId ? births.get(item.leadId) : undefined;
            return Boolean(birth && isMinorOn(birth, item.day));
        }).map((item) => item.key));
    }

    /** True when the clinic attended the patient: the authorization is then part of the clinical record. */
    private static async wasAttended(organizationId: string, leadId: string): Promise<boolean> {
        const supabase = createAdminClient();
        const [sessions, notes] = await Promise.all([
            supabase.from('appointments').select('id').eq('organization_id', organizationId).eq('lead_id', leadId).eq('attendance', 'attended').limit(1),
            supabase.from('session_notes').select('id').eq('organization_id', organizationId).eq('lead_id', leadId).limit(1),
        ]);
        if (sessions.error || notes.error) throw new Error('Não foi possível conferir o prontuário do paciente. Nada foi apagado.');
        return Boolean(sessions.data?.length || notes.data?.length);
    }

    /** LGPD erasure: a patient never attended loses birth date, authorization and file; otherwise they stay with the record. */
    static async eraseForLead(organizationId: string, leadId: string): Promise<void> {
        if (await PatientMinorService.wasAttended(organizationId, leadId)) return;
        const current = await PatientMinorService.row(organizationId, leadId);
        if (!current) return;
        const supabase = createAdminClient();
        if (current.storage_path) {
            const removed = await supabase.storage.from(BUCKET).remove([current.storage_path]);
            if (removed.error) throw new Error('Não foi possível apagar o documento do responsável. Nada foi apagado.');
        }
        const { error } = await supabase.from('patient_minor_records').delete().eq('organization_id', organizationId).eq('lead_id', leadId);
        if (error) throw new Error('Não foi possível apagar os dados de menor. Nada foi apagado.');
    }

    /** For an authorized export (the file is not included). */
    static async exportForLead(organizationId: string, leadId: string): Promise<PatientMinorRecord | null> {
        return PatientMinorService.get(organizationId, leadId);
    }
}
