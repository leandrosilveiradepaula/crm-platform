import { createAdminClient } from '@/lib/supabase/admin';
import { PixProofService } from './PixProofService';
import { ServiceAgentLlmService } from './ServiceAgentLlmService';
import type { WhatsAppReceiptAttachment } from '@/config/whatsapp';

const BUCKET = 'monthly-pix-receipts';
const MAX_FILE_BYTES = 8 * 1024 * 1024;
const MAX_READ_BYTES = 4 * 1024 * 1024;
const RECEIPT_CUE = /\b(comprovante|pix|paguei|pago|pagamento|transferencia|recibo)\b/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type StoredProof = {
    id: string;
    charge_id: string | null;
    conversation_id: string;
    message_external_id: string;
    media_id: string;
    channel: 'whatsapp' | 'whatsapp_evolution';
    mime_type: WhatsAppReceiptAttachment['mimeType'];
    storage_path: string | null;
    file_size: number | null;
    ingest_status: 'pending' | 'stored' | 'failed';
    extraction_status: 'not_run' | 'read' | 'unavailable' | 'failed';
    is_pix_receipt: boolean | null;
    extracted_amount_cents: number | null;
    extracted_date: string | null;
    extracted_txid: string | null;
    extracted_end_to_end_id: string | null;
    extracted_provider: 'anthropic' | 'openai' | null;
    extracted_model: string | null;
    extracted_by: string | null;
    extracted_at: string | null;
    received_at: string;
};

export type PixReceiptListItem = {
    id: string;
    chargeId: string | null;
    patientName: string;
    /** Null while there is no charge for this proof. */
    chargeAmountCents: number | null;
    dueOn: string | null;
    chargeStatus: 'open' | 'paid' | 'replaced' | null;
    /** Still not seen in a bank statement. */
    awaitingStatement: boolean;
    mimeType: WhatsAppReceiptAttachment['mimeType'];
    fileSize: number | null;
    ingestStatus: StoredProof['ingest_status'];
    extractionStatus: StoredProof['extraction_status'];
    isPixReceipt: boolean | null;
    extractedAmountCents: number | null;
    extractedDate: string | null;
    extractedTxid: string | null;
    extractedEndToEndId: string | null;
    extractedProvider: StoredProof['extracted_provider'];
    extractedModel: string | null;
    receivedAt: string;
};

export type PixReceiptDownload = () => Promise<{ bytes: Uint8Array; mimeType: string | null } | null>;

function receiptCue(text: string): boolean {
    const normalized = text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
    return RECEIPT_CUE.test(normalized);
}

export function sniffMime(bytes: Uint8Array): WhatsAppReceiptAttachment['mimeType'] | null {
    if (bytes.length >= 5 && Buffer.from(bytes.subarray(0, 5)).toString('ascii') === '%PDF-') return 'application/pdf';
    if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
    if (bytes.length >= 8 && Buffer.from(bytes.subarray(0, 8)).toString('hex') === '89504e470d0a1a0a') return 'image/png';
    if (bytes.length >= 12 && Buffer.from(bytes.subarray(0, 4)).toString('ascii') === 'RIFF'
        && Buffer.from(bytes.subarray(8, 12)).toString('ascii') === 'WEBP') return 'image/webp';
    return null;
}

function extension(mimeType: WhatsAppReceiptAttachment['mimeType']): string {
    return mimeType === 'image/jpeg' ? 'jpg' : mimeType === 'image/png' ? 'png' : mimeType === 'image/webp' ? 'webp' : 'pdf';
}

function asInteger(value: unknown): number | null {
    const parsed = typeof value === 'number' ? value : Number(value);
    return Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= 50_000_000_000 ? parsed : null;
}

function asFileSize(value: unknown): number | null {
    const parsed = typeof value === 'number' ? value : Number(value);
    return Number.isSafeInteger(parsed) && parsed >= 1 && parsed <= MAX_FILE_BYTES ? parsed : null;
}

function pathFor(organizationId: string, proofId: string, mimeType: WhatsAppReceiptAttachment['mimeType']): string {
    return `${organizationId}/${proofId}.${extension(mimeType)}`;
}

export class PixReceiptService {
    /**
     * Keeps a clearly identified WhatsApp receipt of a patient, linked to the latest open
     * charge when there is one. No file or message is sent to an AI provider
     * here; extraction is always a later, explicitly confirmed finance action.
     */
    static async captureIncoming(input: {
        organizationId: string;
        patientId: string | null;
        conversationId: string;
        messageExternalId: string;
        text: string;
        attachment: WhatsAppReceiptAttachment;
        channel: 'whatsapp' | 'whatsapp_evolution';
    }): Promise<string | null> {
        if (!UUID.test(input.organizationId) || !input.patientId || !UUID.test(input.patientId)
            || !UUID.test(input.conversationId) || !receiptCue(input.text)) return null;
        return PixReceiptService.register({ ...input, patientId: input.patientId });
    }

    private static async register(input: {
        organizationId: string;
        patientId: string;
        conversationId: string;
        messageExternalId: string;
        attachment: WhatsAppReceiptAttachment;
        channel: 'whatsapp' | 'whatsapp_evolution';
    }): Promise<string> {
        const db = createAdminClient();
        const { data: charge, error: chargeError } = await db.from('monthly_billing_charges')
            .select('id').eq('organization_id', input.organizationId).eq('patient_id', input.patientId)
            // With more than one open charge, the receipt goes to the latest one; finance checks it anyway.
            .eq('status', 'open').order('created_at', { ascending: false }).limit(1).maybeSingle();
        if (chargeError) throw new Error('Não foi possível conferir a cobrança Pix aberta.');

        const row = {
            organization_id: input.organizationId,
            charge_id: typeof charge?.id === 'string' ? charge.id : null,
            patient_id: input.patientId,
            conversation_id: input.conversationId,
            message_external_id: input.messageExternalId.slice(0, 200),
            media_id: input.attachment.id.slice(0, 200),
            channel: input.channel,
            mime_type: input.attachment.mimeType,
        };
        const { data, error } = await db.from('monthly_pix_receipts').insert([row]).select('id').single();
        if (!error && data && typeof data.id === 'string') return data.id;
        if (error?.code !== '23505') throw new Error('Não foi possível registrar o comprovante Pix.');
        const { data: existing, error: existingError } = await db.from('monthly_pix_receipts').select('id')
            .eq('organization_id', input.organizationId).eq('message_external_id', row.message_external_id).maybeSingle();
        if (existingError || typeof existing?.id !== 'string') throw new Error('Não foi possível recuperar o comprovante já recebido.');
        return existing.id;
    }

    /**
     * "Salvar como comprovante": for a photo or PDF sent without a word that identifies it.
     * A person chose the file, so no cue is needed. Returns the proof and its patient.
     */
    static async captureFromMessage(organizationId: string, conversationId: string, messageId: string,
        download: (channel: 'whatsapp' | 'whatsapp_evolution', mediaId: string) => PixReceiptDownload,
    ): Promise<{ proofId: string; patientId: string; stored: boolean }> {
        if (![organizationId, conversationId, messageId].every((id) => UUID.test(id))) throw new Error('Mensagem inválida.');
        const db = createAdminClient();
        const [{ data: message }, { data: conversation }] = await Promise.all([
            db.from('omnichannel_messages').select('id,direction,external_id,metadata').eq('organization_id', organizationId)
                .eq('conversation_id', conversationId).eq('id', messageId).maybeSingle(),
            db.from('omnichannel_conversations').select('lead_id').eq('organization_id', organizationId).eq('id', conversationId).maybeSingle(),
        ]);
        if (!message || !conversation) throw new Error('Mensagem não encontrada.');
        const patientId = (conversation as { lead_id: string | null }).lead_id;
        if (!patientId) throw new Error('Ligue a conversa a um paciente para salvar o comprovante.');
        const row = message as { direction: string; external_id: string | null; metadata: { attachment?: { id?: unknown; mimeType?: unknown; channel?: unknown } } | null };
        const attachment = row.metadata?.attachment;
        const mimeType = attachment?.mimeType as WhatsAppReceiptAttachment['mimeType'];
        if (row.direction !== 'inbound' || !attachment || typeof attachment.id !== 'string'
            || !['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].includes(mimeType)) {
            throw new Error('Esta mensagem não tem um arquivo que possa ser salvo.');
        }
        const channel = attachment.channel === 'whatsapp_evolution' ? 'whatsapp_evolution' : 'whatsapp';
        const proofId = await PixReceiptService.register({
            organizationId, patientId, conversationId, messageExternalId: row.external_id ?? messageId,
            attachment: { id: attachment.id, mimeType }, channel,
        });
        await PixReceiptService.storeIncoming(organizationId, proofId, download(channel, attachment.id));
        const { data: saved } = await db.from('monthly_pix_receipts').select('ingest_status')
            .eq('organization_id', organizationId).eq('id', proofId).maybeSingle();
        return { proofId, patientId, stored: saved?.ingest_status === 'stored' };
    }

    /**
     * LGPD erasure: a proof with no charge is not a financial record, so its file goes with the
     * patient. Proofs of a charge are kept with it. Throws so nothing is half-erased.
     */
    static async removeUnchargedForLead(organizationId: string, leadId: string): Promise<void> {
        const db = createAdminClient();
        const { data, error } = await db.from('monthly_pix_receipts').select('id,storage_path')
            .eq('organization_id', organizationId).eq('patient_id', leadId).is('charge_id', null);
        if (error || !Array.isArray(data)) throw new Error('Não foi possível conferir os comprovantes do paciente. Nada foi apagado.');
        const rows = data as Array<{ id: string; storage_path: string | null }>;
        if (!rows.length) return;
        const paths = rows.map((row) => row.storage_path).filter((path): path is string => Boolean(path?.startsWith(`${organizationId}/`)));
        if (paths.length && (await db.storage.from(BUCKET).remove(paths)).error) {
            throw new Error('Não foi possível apagar os arquivos de comprovante. Nada foi apagado.');
        }
        const removed = await db.from('monthly_pix_receipts').delete().eq('organization_id', organizationId).in('id', rows.map((row) => row.id));
        if (removed.error) throw new Error('Não foi possível apagar os comprovantes do paciente.');
    }

    /** Downloads once, validates the actual file signature, then stores it privately. */
    static async storeIncoming(organizationId: string, proofId: string, download: PixReceiptDownload): Promise<void> {
        if (!UUID.test(organizationId) || !UUID.test(proofId)) return;
        const db = createAdminClient();
        const { data, error } = await db.from('monthly_pix_receipts').select('id,mime_type,storage_path,ingest_status')
            .eq('organization_id', organizationId).eq('id', proofId).maybeSingle();
        if (error || !data || data.ingest_status === 'stored' || data.storage_path) return;
        const expected = data.mime_type as WhatsAppReceiptAttachment['mimeType'];
        const file = await download().catch(() => null);
        if (!file || !file.bytes.byteLength || file.bytes.byteLength > MAX_FILE_BYTES || sniffMime(file.bytes) !== expected) {
            await db.from('monthly_pix_receipts').update({ ingest_status: 'failed', updated_at: new Date().toISOString() })
                .eq('organization_id', organizationId).eq('id', proofId).in('ingest_status', ['pending', 'failed']);
            return;
        }
        const path = pathFor(organizationId, proofId, expected);
        const stored = await db.storage.from(BUCKET).upload(path, file.bytes, {
            contentType: expected, upsert: true,
        });
        if (stored.error) {
            await db.from('monthly_pix_receipts').update({ ingest_status: 'failed', updated_at: new Date().toISOString() })
                .eq('organization_id', organizationId).eq('id', proofId).in('ingest_status', ['pending', 'failed']);
            return;
        }
        await db.from('monthly_pix_receipts').update({
            storage_path: path, file_size: file.bytes.byteLength, ingest_status: 'stored', updated_at: new Date().toISOString(),
        }).eq('organization_id', organizationId).eq('id', proofId).in('ingest_status', ['pending', 'failed']);
    }

    static async list(organizationId: string): Promise<PixReceiptListItem[]> {
        const db = createAdminClient();
        const { data, error } = await db.from('monthly_pix_receipts')
            .select('id,charge_id,patient_id,mime_type,file_size,ingest_status,extraction_status,is_pix_receipt,extracted_amount_cents,extracted_date,extracted_txid,extracted_end_to_end_id,extracted_provider,extracted_model,received_at')
            .eq('organization_id', organizationId).order('received_at', { ascending: false }).order('id', { ascending: false }).limit(200);
        if (error || !Array.isArray(data)) throw new Error('Não foi possível carregar os comprovantes Pix.');
        const proofs = data as Array<Pick<StoredProof, 'id' | 'mime_type' | 'file_size' | 'ingest_status' | 'extraction_status' | 'is_pix_receipt' | 'extracted_amount_cents' | 'extracted_date' | 'extracted_txid' | 'extracted_end_to_end_id' | 'extracted_provider' | 'extracted_model' | 'received_at'>
            & { charge_id: string | null; patient_id: string | null }>;
        if (!proofs.length) return [];

        const chargeIds = Array.from(new Set(proofs.map((proof) => proof.charge_id).filter((id): id is string => Boolean(id))));
        const { data: charges, error: chargeError } = chargeIds.length
            ? await db.from('monthly_billing_charges').select('id,patient_id,amount_cents,due_on,status').eq('organization_id', organizationId).in('id', chargeIds)
            : { data: [], error: null };
        if (chargeError || !Array.isArray(charges)) throw new Error('Não foi possível conferir as cobranças dos comprovantes.');
        const chargeRows = charges as { id: string; patient_id: string; amount_cents: number; due_on: string; status: 'open' | 'paid' | 'replaced' }[];
        const chargeMap = new Map(chargeRows.map((charge) => [charge.id, charge]));
        const patientIds = Array.from(new Set(proofs.map((proof) => proof.patient_id ?? chargeMap.get(proof.charge_id ?? '')?.patient_id)
            .filter((id): id is string => Boolean(id))));
        const { data: leads, error: leadError } = await db.from('leads').select('id,contact_name,company')
            .eq('organization_id', organizationId).in('id', patientIds);
        if (leadError || !Array.isArray(leads)) throw new Error('Não foi possível carregar os pacientes dos comprovantes.');
        const leadMap = new Map((leads as { id: string; contact_name: string | null; company: string | null }[])
            .map((lead) => [lead.id, lead.contact_name?.trim() || lead.company?.trim() || 'Paciente']));
        const waiting = new Set((await PixProofService.awaiting(organizationId, { ids: proofs.map((proof) => proof.id) })).map((item) => item.id));

        return proofs.flatMap((proof): PixReceiptListItem[] => {
            const charge = proof.charge_id ? chargeMap.get(proof.charge_id) : undefined;
            if (proof.charge_id && !charge) return [];
            const amountCents = charge ? asInteger(charge.amount_cents) : null;
            const extractedAmountCents = proof.extracted_amount_cents === null ? null : asInteger(proof.extracted_amount_cents);
            if (charge && !amountCents) throw new Error('Os dados de uma cobrança associada estão inconsistentes.');
            return [{
                id: proof.id, chargeId: charge?.id ?? null, patientName: leadMap.get(proof.patient_id ?? charge?.patient_id ?? '') || 'Paciente',
                chargeAmountCents: amountCents, dueOn: charge?.due_on ?? null, chargeStatus: charge?.status ?? null, awaitingStatement: waiting.has(proof.id),
                mimeType: proof.mime_type, fileSize: proof.file_size === null ? null : asFileSize(proof.file_size), ingestStatus: proof.ingest_status,
                extractionStatus: proof.extraction_status, isPixReceipt: proof.is_pix_receipt,
                extractedAmountCents, extractedDate: proof.extracted_date, extractedTxid: proof.extracted_txid,
                extractedEndToEndId: proof.extracted_end_to_end_id, extractedProvider: proof.extracted_provider,
                extractedModel: proof.extracted_model, receivedAt: proof.received_at,
            }];
        });
    }

    static async fileUrl(organizationId: string, proofId: string): Promise<string | null> {
        if (!UUID.test(proofId)) return null;
        const db = createAdminClient();
        const { data, error } = await db.from('monthly_pix_receipts').select('storage_path,ingest_status')
            .eq('organization_id', organizationId).eq('id', proofId).maybeSingle();
        if (error || !data || data.ingest_status !== 'stored' || typeof data.storage_path !== 'string'
            || !data.storage_path.startsWith(`${organizationId}/${proofId}.`)) return null;
        const { data: signed, error: signError } = await db.storage.from(BUCKET).createSignedUrl(data.storage_path, 90);
        return signError || !signed?.signedUrl ? null : signed.signedUrl;
    }

    /** Sends image bytes to the organization's selected provider only on explicit finance action. */
    static async extract(organizationId: string, userId: string, proofId: string) {
        if (!UUID.test(proofId)) return { ok: false as const, message: 'Comprovante inválido.' };
        const db = createAdminClient();
        const { data, error } = await db.from('monthly_pix_receipts')
            .select('id,mime_type,storage_path,ingest_status,extraction_status').eq('organization_id', organizationId).eq('id', proofId).maybeSingle();
        if (error || !data || data.ingest_status !== 'stored' || typeof data.storage_path !== 'string') {
            return { ok: false as const, message: 'O arquivo do comprovante não está disponível para leitura.' };
        }
        if (data.extraction_status === 'read') return { ok: false as const, message: 'Este comprovante já foi lido. Use a sugestão existente e confira o crédito no extrato.' };
        if (data.mime_type === 'application/pdf') return { ok: false as const, message: 'A leitura automática aceita imagens JPG, PNG ou WebP. Abra o PDF e confira manualmente.' };
        const { data: file, error: downloadError } = await db.storage.from(BUCKET).download(data.storage_path);
        if (downloadError || !file || file.size > MAX_READ_BYTES) return { ok: false as const, message: 'Não foi possível carregar a imagem para leitura.' };
        const bytes = new Uint8Array(await file.arrayBuffer());
        if (sniffMime(bytes) !== data.mime_type) return { ok: false as const, message: 'O arquivo salvo não corresponde ao tipo de imagem esperado.' };
        const result = await ServiceAgentLlmService.readPixReceipt(
            organizationId, data.mime_type as 'image/jpeg' | 'image/png' | 'image/webp', bytes,
        );
        if (!result.ok) return result;
        const now = new Date().toISOString();
        const { error: updateError } = await db.from('monthly_pix_receipts').update({
            extraction_status: 'read', is_pix_receipt: result.value.isPixReceipt,
            extracted_amount_cents: result.value.amountCents, extracted_date: result.value.transactionDate,
            extracted_txid: result.value.txid, extracted_end_to_end_id: result.value.endToEndId,
            extracted_provider: result.provider, extracted_model: result.model, extracted_by: userId,
            extracted_at: now, updated_at: now,
        }).eq('organization_id', organizationId).eq('id', proofId).eq('storage_path', data.storage_path);
        if (updateError) return { ok: false as const, message: 'A leitura terminou, mas não foi possível registrar o resultado. Atualize e tente novamente.' };
        return { ok: true as const, value: result.value };
    }
}
