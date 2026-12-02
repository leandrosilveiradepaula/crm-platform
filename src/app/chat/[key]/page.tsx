import type { Metadata } from 'next';
import { WebChatWindow } from '@/components/webchat/WebChatWindow';
import { WebChatService } from '@/services/WebChatService';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ key: string }> }): Promise<Metadata> {
    const chat = await WebChatService.byKey((await params).key).catch(() => null);
    return { title: chat ? chat.settings.title : 'Chat indisponível', robots: { index: false, follow: false } };
}

/** The site chat window: opened inside the clinic's site by /webchat.js, or directly by link. */
export default async function WebChatPage({ params }: { params: Promise<{ key: string }> }) {
    const key = (await params).key;
    const chat = await WebChatService.byKey(key).catch(() => null);
    if (!chat) {
        return (
            <main className="flex min-h-dvh items-center justify-center bg-background p-6 text-center">
                <div className="space-y-2">
                    <h1 className="ds-type-section-title font-semibold text-foreground">Chat indisponível</h1>
                    <p className="ds-type-body text-muted-foreground">Este chat está desligado no momento. Tente outro canal de contato da clínica.</p>
                </div>
            </main>
        );
    }
    return (
        <WebChatWindow chatKey={key} title={chat.settings.title} greeting={chat.settings.greeting}
            organizationName={chat.organizationName} askPhone={chat.settings.askPhone} />
    );
}
