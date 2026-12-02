import { NextResponse } from 'next/server';
import { WebChatError, WebChatService } from '@/services/WebChatService';
import {
    WEBCHAT_TOKEN, cleanWebChatName, cleanWebChatPhone, cleanWebChatText,
} from '@/config/webchat';

export const dynamic = 'force-dynamic';

/**
 * Public API of the site chat. The chat key in the path names the
 * organization (only while its chat is on); the visitor token in the
 * `x-webchat-token` header names the visitor's own conversation. Answers
 * never carry notes, system lines or data of other conversations.
 */

const noStore = { 'Cache-Control': 'no-store' };
const fail = (status: number, error: string) => NextResponse.json({ error }, { status, headers: noStore });
const tokenOf = (request: Request) => {
    const token = request.headers.get('x-webchat-token') || '';
    return WEBCHAT_TOKEN.test(token) ? token : null;
};
const isTime = (value: string | null): value is string => Boolean(value && value.length <= 40 && Number.isFinite(Date.parse(value)));

export async function GET(request: Request, { params }: { params: Promise<{ key: string }> }) {
    const chat = await WebChatService.byKey((await params).key).catch(() => null);
    if (!chat) return fail(404, 'not_found');
    const token = tokenOf(request);
    if (!token) return fail(400, 'invalid');
    const after = new URL(request.url).searchParams.get('after');
    try {
        const messages = await WebChatService.messages(chat.organizationId, token, isTime(after) ? after : null);
        return NextResponse.json({ messages }, { headers: noStore });
    } catch {
        return fail(500, 'failed');
    }
}

export async function POST(request: Request, { params }: { params: Promise<{ key: string }> }) {
    const chat = await WebChatService.byKey((await params).key).catch(() => null);
    if (!chat) return fail(404, 'not_found');
    const token = tokenOf(request);
    if (!token) return fail(400, 'invalid');
    const length = Number(request.headers.get('content-length') || 0);
    if (length > 8_000) return fail(413, 'too_large');
    let body: Record<string, unknown>;
    try {
        const raw = await request.text();
        if (raw.length > 8_000) return fail(413, 'too_large');
        body = JSON.parse(raw) as Record<string, unknown>;
    } catch {
        return fail(400, 'invalid');
    }
    // Honeypot: a field people never see; bots fill it.
    if (typeof body.website === 'string' && body.website.trim()) return NextResponse.json({ messages: [] }, { headers: noStore });
    const text = cleanWebChatText(body.text);
    if (!text) return fail(400, 'Escreva a mensagem (até 1000 caracteres).');
    try {
        await WebChatService.post(chat.organizationId, token, {
            text, name: cleanWebChatName(body.name), phone: chat.settings.askPhone ? cleanWebChatPhone(body.phone) : null,
        });
        const after = typeof body.after === 'string' && isTime(body.after) ? body.after : null;
        const messages = await WebChatService.messages(chat.organizationId, token, after);
        return NextResponse.json({ messages }, { headers: noStore });
    } catch (error) {
        if (error instanceof WebChatError) return fail(error.code === 'rate_limited' ? 429 : error.code === 'invalid' ? 400 : 500, error.message);
        return fail(500, 'Não foi possível enviar a mensagem.');
    }
}
