import { randomUUID } from 'node:crypto';
import { createAdminClient } from '@/lib/supabase/admin';
import type { PatientReferral, PatientReferralInput } from '@/config/patient-health-plan';
import type { ReferralFact } from '@/config/health-plan-rules';
import { EvolutionService } from './EvolutionService';
import { sniffMime } from './PixReceiptService';
import { ServiceAgentLlmService, cleanCid, type ReferralExtraction } from './ServiceAgentLlmService';
import { WhatsAppService } from './WhatsAppService';

const BUCKET = 'patient-referrals';
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const MAX_READ_BYTES = 4 * 1024 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
type Mime = 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';
const MIMES: readonly string[] = ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'];

interface Row {
    id: string; mime_type: string; cid: string | null; doctor_name: string | null; issued_on: string | null; valid_until: string | null; sessions_authorized: number | null; signature_confirmed: boolean;
    signature_confirmed_at: string | null; extraction_status: PatientReferral['extractionStatus']; created_at: string;
}
const COLUMNS = 'id,mime_type,cid,doctor_name,issued_on,valid_until,sessions_authorized,signature_confirmed,signature_confirmed_at,extraction_status,created_at';
const view = (row: Row): PatientReferral => ({
    id: row.id, mimeType: row.mime_type, cid: row.cid ?? '', doctorName: row.doctor_name ?? '', issuedOn: row.issued_on,
    validUntil: row.valid_until, sessionsAuthorized: row.sessions_authorized,
    signatureConfirmed: row.signature_confirmed, signatureConfirmedAt: row.signature_confirmed_at, extractionStatus: row.extraction_status, createdAt: row.created_at,
});
const referralFactOf = (row: { issued_on: string | null; valid_until: string | null; sessions_authorized: number | null; created_at: string }): ReferralFact => ({
    issuedOn: row.issued_on, validUntil: row.valid_until, sessionsAuthorized: row.sessions_authorized, receivedOn: row.created_at.slice(0, 10),
});
const extension = (mime: Mime) => mime === 'image/jpeg' ? 'jpg' : mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'pdf';
const validDate = (value: unknown): string | null => {
    if (typeof value !== 'string' || !DATE.test(value)) return null;
    const date = new Date(`${value}T00:00:00Z`);
    return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? value : null;
};

/** Medical referrals (encaminhamentos) with CID received from the patient on WhatsApp. Server-only; callers check the permission. */
export class PatientReferralService {
    /** Records who opened referral data. Throws when the record cannot be written, so nothing is shown unrecorded. */
    static async audit(organizationId: string, userId: string, leadId: string, what: string): Promise<void> {
        const { error } = await createAdminClient().from('audit_logs').insert({
            user_name: userId, organization_id: organizationId, action: 'clinical.referral.view', details: `lead ${leadId}: ${what}`, category: 'security',
        });
        if (error) throw new Error('Não foi possível registrar o acesso; tente de novo.');
    }

    static async list(organizationId: string, leadId: string): Promise<PatientReferral[]> {
        const { data, error } = await createAdminClient().from('patient_referrals').select(COLUMNS)
            .eq('organization_id', organizationId).eq('lead_id', leadId).order('created_at', { ascending: false }).limit(50);
        if (error || !Array.isArray(data)) throw new Error('Não foi possível carregar os encaminhamentos.');
        return (data as Row[]).map(view);
    }

    /** The checked referrals of the patient with their validity and quantity, for the plan rules. */
    static async confirmedFacts(organizationId: string, leadId: string): Promise<ReferralFact[]> {
        const { data, error } = await createAdminClient().from('patient_referrals').select('issued_on,valid_until,sessions_authorized,created_at')
            .eq('organization_id', organizationId).eq('lead_id', leadId).eq('signature_confirmed', true).limit(50);
        if (error || !Array.isArray(data)) throw new Error('REFERRAL_UNAVAILABLE');
        return (data as Array<{ issued_on: string | null; valid_until: string | null; sessions_authorized: number | null; created_at: string }>).map(referralFactOf);
    }

    /** The checked referrals of many patients at once (one query per 150 patients), by patient. */
    static async confirmedFactsForLeads(organizationId: string, leadIds: string[]): Promise<Map<string, ReferralFact[]>> {
        const byLead = new Map<string, ReferralFact[]>();
        for (let index = 0; index < leadIds.length; index += 150) {
            const { data, error } = await createAdminClient().from('patient_referrals').select('lead_id,issued_on,valid_until,sessions_authorized,created_at')
                .eq('organization_id', organizationId).eq('signature_confirmed', true).in('lead_id', leadIds.slice(index, index + 150));
            if (error || !Array.isArray(data)) throw new Error('REFERRAL_UNAVAILABLE');
            for (const row of data as Array<{ lead_id: string; issued_on: string | null; valid_until: string | null; sessions_authorized: number | null; created_at: string }>) {
                byLead.set(row.lead_id, [...(byLead.get(row.lead_id) ?? []), referralFactOf(row)]);
            }
        }
        return byLead;
    }

    /** CID, doctor and date of the latest checked referral; for the therapist of that patient (no file). */
    static async latestSummary(organizationId: string, leadId: string): Promise<{ cid: string; doctorName: string; issuedOn: string | null } | null> {
        const { data, error } = await createAdminClient().from('patient_referrals').select('cid,doctor_name,issued_on')
            .eq('organization_id', organizationId).eq('lead_id', leadId).eq('signature_confirmed', true).order('created_at', { ascending: false }).limit(1);
        if (error) throw new Error('REFERRAL_UNAVAILABLE');
        const row = (data as Array<{ cid: string | null; doctor_name: string | null; issued_on: string | null }> | null)?.[0];
        return row ? { cid: row.cid ?? '', doctorName: row.doctor_name ?? '', issuedOn: row.issued_on } : null;
    }

    /** Saves the file of a message the patient sent as the patient's referral. The conversation must be linked to that patient. */
    static async capture(organizationId: string, userId: string, input: { conversationId: string; messageId: string; leadId: string }): Promise<string> {
        if (![input.conversationId, input.messageId, input.leadId].every((id) => UUID.test(id))) throw new Error('Mensagem inválida.');
        const db = createAdminClient();
        const [{ data: message }, { data: conversation }] = await Promise.all([
            db.from('omnichannel_messages').select('id,direction,external_id,metadata').eq('organization_id', organizationId)
                .eq('conversation_id', input.conversationId).eq('id', input.messageId).maybeSingle(),
            db.from('omnichannel_conversations').select('lead_id').eq('organization_id', organizationId).eq('id', input.conversationId).maybeSingle(),
        ]);
        if (!message || !conversation) throw new Error('Mensagem não encontrada.');
        if ((conversation as { lead_id: string | null }).lead_id !== input.leadId) throw new Error('Esta conversa não está ligada a este paciente.');
        const row = message as { direction: string; external_id: string | null; metadata: { attachment?: { id?: unknown; mimeType?: unknown; channel?: unknown } } | null };
        const attachment = row.metadata?.attachment;
        if (row.direction !== 'inbound' || !attachment || typeof attachment.id !== 'string' || !MIMES.includes(attachment.mimeType as string)) {
            throw new Error('Esta mensagem não tem um arquivo que possa ser salvo.');
        }
        const source = (row.external_id ?? input.messageId).slice(0, 200);
        const { data: existing } = await db.from('patient_referrals').select('id').eq('organization_id', organizationId).eq('source_external_id', source).maybeSingle();
        if (existing) return (existing as { id: string }).id;

        const file = attachment.channel === 'whatsapp_evolution'
            ? await EvolutionService.downloadMedia(organizationId, attachment.id, MAX_FILE_BYTES).catch(() => null)
            : await WhatsAppService.downloadMedia(organizationId, attachment.id, MAX_FILE_BYTES).catch(() => null);
        if (!file || !file.bytes.byteLength || file.bytes.byteLength > MAX_FILE_BYTES) throw new Error('Não foi possível baixar o arquivo. Peça para o paciente enviar de novo.');
        const mime = sniffMime(file.bytes);
        if (!mime || mime !== attachment.mimeType) throw new Error('O arquivo recebido não é uma imagem ou PDF válido.');

        const id = randomUUID();
        const path = `${organizationId}/${id}.${extension(mime)}`;
        const stored = await db.storage.from(BUCKET).upload(path, file.bytes, { contentType: mime, upsert: false });
        if (stored.error) throw new Error('Não foi possível guardar o arquivo.');
        const { error } = await db.from('patient_referrals').insert({
            id, organization_id: organizationId, lead_id: input.leadId, storage_path: path, mime_type: mime, file_size: file.bytes.byteLength,
            source_external_id: source, created_by: userId,
        });
        if (error) {
            await db.storage.from(BUCKET).remove([path]);
            if (error.code === '23505') {
                const { data: raced } = await db.from('patient_referrals').select('id').eq('organization_id', organizationId).eq('source_external_id', source).maybeSingle();
                if (raced) return (raced as { id: string }).id;
            }
            throw new Error('Não foi possível registrar o encaminhamento.');
        }
        return id;
    }

    /** Saves what the Recepção checked. Confirming the signature records who did it and when. */
    static async update(organizationId: string, userId: string, id: string, input: PatientReferralInput): Promise<void> {
        if (!UUID.test(id)) throw new Error('Encaminhamento inválido.');
        const cidText = typeof input.cid === 'string' ? input.cid.trim() : '';
        const cid = cidText ? cleanCid(cidText) : null;
        if (cidText && !cid) throw new Error('Informe o CID como F41.1 (letra e números).');
        const doctor = typeof input.doctorName === 'string' ? input.doctorName.replace(/\s+/g, ' ').trim().slice(0, 200) : '';
        const issuedOn = input.issuedOn ? validDate(input.issuedOn) : null;
        if (input.issuedOn && !issuedOn) throw new Error('Confira a data do encaminhamento.');
        const validUntil = input.validUntil ? validDate(input.validUntil) : null;
        if (input.validUntil && !validUntil) throw new Error('Confira a validade do encaminhamento.');
        if (validUntil && issuedOn && validUntil < issuedOn) throw new Error('A validade do encaminhamento não pode ser anterior à data dele.');
        const quantity = input.sessionsAuthorized === null || input.sessionsAuthorized === undefined || (input.sessionsAuthorized as unknown) === '' ? null : Number(input.sessionsAuthorized);
        if (quantity !== null && (!Number.isInteger(quantity) || quantity < 1 || quantity > 500)) throw new Error('Informe as sessões autorizadas como um número de 1 a 500.');
        const db = createAdminClient();
        const { data: current } = await db.from('patient_referrals').select('signature_confirmed,signature_confirmed_by,signature_confirmed_at')
            .eq('organization_id', organizationId).eq('id', id).maybeSingle();
        if (!current) throw new Error('Encaminhamento não encontrado.');
        const was = (current as { signature_confirmed: boolean }).signature_confirmed;
        const now = new Date().toISOString();
        const signature = input.signatureConfirmed === true
            ? (was ? {} : { signature_confirmed: true, signature_confirmed_by: userId, signature_confirmed_at: now })
            : { signature_confirmed: false, signature_confirmed_by: null, signature_confirmed_at: null };
        const { error } = await db.from('patient_referrals').update({ cid, doctor_name: doctor || null, issued_on: issuedOn, valid_until: validUntil, sessions_authorized: quantity, ...signature, updated_at: now })
            .eq('organization_id', organizationId).eq('id', id);
        if (error) throw new Error('Não foi possível salvar o encaminhamento.');
    }

    /** AI suggestion of CID, doctor and date. Images only; nothing is saved: the Recepção checks and saves. */
    static async suggest(organizationId: string, id: string): Promise<{ ok: true; value: ReferralExtraction } | { ok: false; message: string }> {
        if (!UUID.test(id)) return { ok: false, message: 'Encaminhamento inválido.' };
        const db = createAdminClient();
        const { data } = await db.from('patient_referrals').select('mime_type,storage_path').eq('organization_id', organizationId).eq('id', id).maybeSingle();
        const row = data as { mime_type: Mime; storage_path: string } | null;
        if (!row) return { ok: false, message: 'Encaminhamento não encontrado.' };
        if (row.mime_type === 'application/pdf') return { ok: false, message: 'A leitura automática aceita imagens JPG, PNG ou WebP. Abra o PDF e digite os dados.' };
        const { data: file, error } = await db.storage.from(BUCKET).download(row.storage_path);
        if (error || !file || file.size > MAX_READ_BYTES) return { ok: false, message: 'Não foi possível carregar a imagem para leitura.' };
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (sniffMime(bytes) !== row.mime_type) return { ok: false, message: 'O arquivo salvo não corresponde ao tipo de imagem esperado.' };
        const result = await ServiceAgentLlmService.readReferral(organizationId, row.mime_type, bytes);
        await db.from('patient_referrals').update({ extraction_status: result.ok ? 'read' : 'failed', updated_at: new Date().toISOString() })
            .eq('organization_id', organizationId).eq('id', id);
        return result;
    }

    /** Short signed link to the file (90 s). */
    static async signedUrl(organizationId: string, id: string): Promise<{ url: string; leadId: string } | null> {
        if (!UUID.test(id)) return null;
        const db = createAdminClient();
        const { data } = await db.from('patient_referrals').select('storage_path,lead_id').eq('organization_id', organizationId).eq('id', id).maybeSingle();
        const row = data as { storage_path: string; lead_id: string } | null;
        if (!row || !row.storage_path.startsWith(`${organizationId}/`)) return null;
        const { data: signed, error } = await db.storage.from(BUCKET).createSignedUrl(row.storage_path, 90);
        return error || !signed?.signedUrl ? null : { url: signed.signedUrl, leadId: row.lead_id };
    }

    static async leadOf(organizationId: string, id: string): Promise<string | null> {
        if (!UUID.test(id)) return null;
        const { data } = await createAdminClient().from('patient_referrals').select('lead_id').eq('organization_id', organizationId).eq('id', id).maybeSingle();
        return (data as { lead_id: string } | null)?.lead_id ?? null;
    }

    static async remove(organizationId: string, id: string): Promise<void> {
        if (!UUID.test(id)) throw new Error('Encaminhamento inválido.');
        const db = createAdminClient();
        const { data } = await db.from('patient_referrals').select('storage_path').eq('organization_id', organizationId).eq('id', id).maybeSingle();
        const path = (data as { storage_path: string } | null)?.storage_path;
        if (!path) return;
        const removed = await db.storage.from(BUCKET).remove([path]);
        if (removed.error) throw new Error('Não foi possível apagar o arquivo.');
        const { error } = await db.from('patient_referrals').delete().eq('organization_id', organizationId).eq('id', id);
        if (error) throw new Error('Não foi possível apagar o encaminhamento.');
    }

    /** LGPD erasure: removes every referral file of the patient. The rows go with the patient row (trigger). Throws so nothing is half-erased. */
    static async removeFilesForLead(organizationId: string, leadId: string): Promise<void> {
        const db = createAdminClient();
        const { data, error } = await db.from('patient_referrals').select('storage_path').eq('organization_id', organizationId).eq('lead_id', leadId);
        if (error || !Array.isArray(data)) throw new Error('Não foi possível conferir os encaminhamentos do paciente. Nada foi apagado.');
        const paths = (data as Array<{ storage_path: string }>).map((row) => row.storage_path).filter((path) => path.startsWith(`${organizationId}/`));
        if (!paths.length) return;
        const removed = await db.storage.from(BUCKET).remove(paths);
        if (removed.error) throw new Error('Não foi possível apagar os arquivos de encaminhamento. Nada foi apagado.');
    }

    /** Referral data of the patient for an authorized export (the files are not included). */
    static async exportForLead(organizationId: string, leadId: string): Promise<unknown[]> {
        return PatientReferralService.list(organizationId, leadId);
    }
}
