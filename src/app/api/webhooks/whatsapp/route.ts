import { after, NextResponse } from 'next/server';
import { WHATSAPP_LIMITS, WHATSAPP_SIGNATURE_MISMATCH, parseWhatsAppWebhook } from '@/config/whatsapp';
import { verifyHubSignature } from '@/lib/hub-signature';
import { ChannelConnectionService } from '@/services/ChannelConnectionService';
import { PixReceiptService } from '@/services/PixReceiptService';
import { WhatsAppService } from '@/services/WhatsAppService';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
// Audio notes are downloaded and transcribed after the answer to Meta.
export const maxDuration = 60;

/**
 * WhatsApp Cloud API webhook (public). GET answers Meta's subscription check
 * with an organization's verify token. POST is accepted only when the
 * signature matches the app secret of the organization that owns the
 * business number; messages are stored and the assistant answers afterwards.
 */
export async function GET(request: Request) {
    const url = new URL(request.url);
    const mode = url.searchParams.get('hub.mode');
    const token = url.searchParams.get('hub.verify_token') || '';
    const challenge = url.searchParams.get('hub.challenge') || '';
    if (mode === 'subscribe' && /^[A-Za-z0-9_-]{1,200}$/.test(challenge) && await ChannelConnectionService.verifyTokenMatches('whatsapp', token)) {
        return new NextResponse(challenge, { status: 200, headers: { 'Content-Type': 'text/plain' } });
    }
    return new NextResponse('Forbidden', { status: 403 });
}

export async function POST(request: Request) {
    const length = Number(request.headers.get('content-length') || '0');
    if (length > WHATSAPP_LIMITS.bodyBytes) return new NextResponse('Payload too large', { status: 413 });
    const raw = await request.text();
    if (raw.length > WHATSAPP_LIMITS.bodyBytes) return new NextResponse('Payload too large', { status: 413 });
    let payload: unknown;
    try { payload = JSON.parse(raw); } catch { return new NextResponse('Bad request', { status: 400 }); }

    const signature = request.headers.get('x-hub-signature-256');
    const deliveries = parseWhatsAppWebhook(payload);
    let accepted = 0;
    let failed = 0;
    const replies: Array<{ organizationId: string; conversationId: string }> = [];
    const phoneRequests: Array<{ organizationId: string; conversationId: string }> = [];
    const notes: Array<{ organizationId: string; noteId: string; mediaId: string }> = [];
    const receipts: Array<{ organizationId: string; proofId: string; mediaId: string }> = [];
    for (const delivery of deliveries) {
        const connection = await ChannelConnectionService.byExternalId('whatsapp', delivery.phoneNumberId);
        const secrets = connection ? ChannelConnectionService.secrets(connection) : null;
        // Without the number's app secret and a matching signature, nothing is read or written.
        if (!connection || !secrets?.appSecret) continue;
        if (!verifyHubSignature(raw, signature, secrets.appSecret)) {
            // Shown in Configurações → Canais, so a wrong app secret is not a silent failure.
            await ChannelConnectionService.recordTest(connection.organization_id, 'whatsapp', { ok: false, message: WHATSAPP_SIGNATURE_MISMATCH });
            continue;
        }
        accepted++;
        for (const status of delivery.statuses) {
            await WhatsAppService.applyStatus(connection.organization_id, status);
            // A failed delivery shows Meta's reason in Configurações → Canais.
            if (status.status === 'failed') {
                await ChannelConnectionService.recordTest(connection.organization_id, 'whatsapp', {
                    ok: false, message: `A Meta não entregou uma mensagem${status.error ? `: ${status.error}` : ''}.`,
                });
            }
        }
        for (const inbound of delivery.inbound) {
            try {
                const result = await WhatsAppService.receive(connection.organization_id, inbound);
                if (result.askPhone) phoneRequests.push({ organizationId: connection.organization_id, conversationId: result.conversationId });
                if (result.sessionNoteId && inbound.media) notes.push({ organizationId: connection.organization_id, noteId: result.sessionNoteId, mediaId: inbound.media.id });
                else if (result.pixReceiptId && inbound.receiptAttachment) receipts.push({ organizationId: connection.organization_id, proofId: result.pixReceiptId, mediaId: inbound.receiptAttachment.id });
                else if (!result.duplicate && result.handledBy === 'agent') replies.push({ organizationId: connection.organization_id, conversationId: result.conversationId });
            } catch {
                failed++;
                console.error('[whatsapp] message not stored');
            }
        }
    }
    if (deliveries.length && !accepted) return new NextResponse('Forbidden', { status: 403 });
    // Meta delivers again on errors; stored messages are deduplicated by their id.
    if (failed) return new NextResponse('Retry later', { status: 503 });

    // Answer Meta right away; the assistant replies after the response is sent.
    const unique = [...new Map(replies.map((item) => [item.conversationId, item])).values()];
    if (notes.length) {
        after(async () => {
            for (const note of notes) {
                try {
                    await WhatsAppService.processSessionNote(note.organizationId, note.noteId, {
                        kind: 'cloud', download: () => WhatsAppService.downloadMedia(note.organizationId, note.mediaId),
                    });
                } catch { console.error('[whatsapp] audio note not processed'); }
            }
        });
    }
    if (receipts.length) {
        after(async () => {
            for (const receipt of receipts) {
                try {
                    await PixReceiptService.storeIncoming(receipt.organizationId, receipt.proofId,
                        () => WhatsAppService.downloadMedia(receipt.organizationId, receipt.mediaId, 8 * 1024 * 1024));
                } catch { console.error('[whatsapp] Pix receipt attachment not stored'); }
            }
        });
    }
    if (phoneRequests.length) {
        after(async () => {
            for (const item of phoneRequests) {
                try { await WhatsAppService.requestPhone(item.organizationId, item.conversationId); }
                catch { console.error('[whatsapp] phone request failed'); }
            }
        });
    }
    if (unique.length) {
        after(async () => {
            for (const item of unique) {
                try { await WhatsAppService.agentReply(item.organizationId, item.conversationId); }
                catch { console.error('[whatsapp] assistant reply failed'); }
            }
        });
    }
    return NextResponse.json({ received: accepted });
}
