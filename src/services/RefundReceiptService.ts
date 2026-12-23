import { createAdminClient } from '@/lib/supabase/admin';
import { sniffMime } from '@/services/PixReceiptService';

// Same private bucket as the Pix receipts (no new storage configuration); refund receipts live under refunds/<org>/.
const BUCKET = 'monthly-pix-receipts';
const MAX_BYTES = 8 * 1024 * 1024;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EXTENSION = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' } as const;

/** Receipt files of refund installments. Server-only; the caller enforces billing permissions. */
export class RefundReceiptService {
    /** Validates the real file signature (not the name or declared type) and stores it privately. */
    static async store(organizationId: string, file: File): Promise<{ ok: true; path: string; mime: keyof typeof EXTENSION } | { ok: false; error: string }> {
        if (!file.size) return { ok: false, error: 'O comprovante está vazio.' };
        if (file.size > MAX_BYTES) return { ok: false, error: 'O comprovante passa de 8 MB.' };
        const bytes = new Uint8Array(await file.arrayBuffer());
        const mime = sniffMime(bytes);
        if (!mime) return { ok: false, error: 'Envie o comprovante em PDF, JPG, PNG ou WebP.' };
        const path = `refunds/${organizationId}/${crypto.randomUUID()}.${EXTENSION[mime]}`;
        const { error } = await createAdminClient().storage.from(BUCKET).upload(path, bytes, { contentType: mime, upsert: false });
        return error ? { ok: false, error: 'Não foi possível guardar o comprovante.' } : { ok: true, path, mime };
    }

    static async remove(path: string) {
        await createAdminClient().storage.from(BUCKET).remove([path]).catch(() => undefined);
    }

    /** Short-lived link to the receipt of one installment of this organization. */
    static async url(organizationId: string, installmentId: string): Promise<string | null> {
        if (!UUID.test(installmentId)) return null;
        const db = createAdminClient();
        const { data, error } = await db.from('appointment_refund_installments').select('receipt_path')
            .eq('organization_id', organizationId).eq('id', installmentId).maybeSingle();
        const path = (data as { receipt_path: string | null } | null)?.receipt_path;
        if (error || !path || !path.startsWith(`refunds/${organizationId}/`)) return null;
        const { data: signed, error: signError } = await db.storage.from(BUCKET).createSignedUrl(path, 90);
        return signError || !signed?.signedUrl ? null : signed.signedUrl;
    }
}
