'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { TeamChatPanel, useTeamChat, useTeamChatSeen } from '@/components/inbox/TeamChat';
import type { TeamChatRoom } from '@/config/team-chat';

/** Atendimento → Chat da equipe: the team chat as a full page, with channels and direct messages on the side. */
export function TeamChatWorkspace({ userId, userName }: { userId: string; userName: string | null }) {
    const router = useRouter();
    const data = useTeamChat(true);
    const [room, setRoom] = useState<TeamChatRoom>('geral');
    const { unread, refresh } = useTeamChatSeen(userId, userName, data, room);
    return (
        <div data-qa-region="team-chat-page" className="flex h-[calc(100dvh-14rem)] min-h-[28rem] overflow-hidden md:h-[calc(100dvh-11rem)] rounded-[var(--radius-panel)] border border-border bg-card shadow-[var(--shadow-card)]">
            <TeamChatPanel
                userId={userId}
                data={data}
                unread={unread}
                room={room}
                onRoomChange={(next) => { refresh(); setRoom(next); }}
                layout="page"
                onOpenConversation={(id) => router.push(`/atendimento?conversa=${id}`)}
            />
        </div>
    );
}
