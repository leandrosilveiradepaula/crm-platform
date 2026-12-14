import { after, NextResponse } from 'next/server';
import { WHATSAPP_LIMITS } from '@/config/whatsapp';
import { EVOLUTION_TOKEN_HEADER, isTestNumberAllowed, parseEvolutionWebhook } from '@/config/evolution';
import { EvolutionService } from '@/services/EvolutionService';
import { PixReceiptService } from '@/services/PixReceiptService';
import { WhatsAppService } from '@/services/WhatsAppService';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Audio notes are downloaded and transcribed after the answer to Evolution.
export const maxDuration = 60;

/**
 * WhatsApp through Evolution API (public). A delivery is read only when its
 * instance belongs to an enabled connection and the secret header the CRM
 * configured on that instance matches; then it follows the same path as the
 * official Cloud API webhook.
 */
export async function POST(request: Request) {
    const length = Number(request.headers.get('content-length') || '0');
    if (length > WHATSAPP_LIMITS.bodyBytes) return new NextResponse('Payload too large', { status: 413 });
    const raw = await request.text();
    if (raw.length > WHATSAPP_LIMITS.bodyBytes) return new NextResponse('Payload too large', { status: 413 });
    let payload: unknown;
    try { payload = JSON.parse(raw); } catch { return new NextResponse('Bad request', { status: 400 }); }

    const delivery = parseEvolutionWebhook(payload);
    if (!delivery) return NextResponse.json({ received: 0 });
    const connection = await EvolutionService.forWebhook(delivery.instance, request.headers.get(EVOLUTION_TOKEN_HEADER));
    if (!connection) return new NextResponse('Forbidden', { status: 403 });

    const organizationId = connection.organization_id;
    // Test mode (a personal phone): messages from numbers off the test list are ignored, not stored.
    const allowed = (await EvolutionService.row(organizationId).catch(() => null))?.allowed_numbers ?? [];
    const inbound = delivery.inbound.filter((message) => isTestNumberAllowed(message.waId, allowed));
    const replies = new Set<string>();
    const notes: Array<{ noteId: string; messageId: string }> = [];
    const receipts: Array<{ proofId: string; messageId: string }> = [];
    let failed = 0;
    for (const message of inbound) {
        try {
            const result = await WhatsAppService.receive(organizationId, message, { via: 'evolution' });
            if (result.sessionNoteId && message.media) notes.push({ noteId: result.sessionNoteId, messageId: message.media.id });
            else if (result.pixReceiptId && message.receiptAttachment) receipts.push({ proofId: result.pixReceiptId, messageId: message.receiptAttachment.id });
            else if (!result.duplicate && result.handledBy === 'agent') replies.add(result.conversationId);
        } catch {
            failed++;
            console.error('[evolution] message not stored');
        }
    }
    if (failed) return new NextResponse('Retry later', { status: 503 });

    if (notes.length) {
        after(async () => {
            for (const note of notes) {
                try {
                    await WhatsAppService.processSessionNote(organizationId, note.noteId, {
                        kind: 'cloud', download: () => EvolutionService.downloadMedia(organizationId, note.messageId),
                    });
                } catch { console.error('[evolution] audio note not processed'); }
            }
        });
    }
    if (receipts.length) {
        after(async () => {
            for (const receipt of receipts) {
                try {
                    await PixReceiptService.storeIncoming(organizationId, receipt.proofId,
                        () => EvolutionService.downloadMedia(organizationId, receipt.messageId, 8 * 1024 * 1024));
                } catch { console.error('[evolution] Pix receipt attachment not stored'); }
            }
        });
    }
    if (replies.size) {
        after(async () => {
            for (const conversationId of replies) {
                try { await WhatsAppService.agentReply(organizationId, conversationId); }
                catch { console.error('[evolution] assistant reply failed'); }
            }
        });
    }
    return NextResponse.json({ received: inbound.length });
}
