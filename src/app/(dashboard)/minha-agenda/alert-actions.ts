'use server';

import { headers } from 'next/headers';
import { requireSessionContext } from '@/lib/auth-server';
import { AgendaAlertService, type PushDevice } from '@/services/AgendaAlertService';
import { SessionNoteService } from '@/services/SessionNoteService';
import type { AgendaAlertKind, AgendaAlertPreferences } from '../../../config/agenda-alerts';

export interface MyAlertsView {
    /** The clinic turned the alerts on. */
    enabled: boolean;
    /** The person is linked to a professional of the agenda (alerts are about that agenda). */
    linked: boolean;
    /** Push keys ready on the server (null: not configured yet). */
    publicKey: string | null;
    offered: Record<AgendaAlertKind, boolean>;
    preferences: AgendaAlertPreferences;
    devices: PushDevice[];
}

type Result<T = undefined> = { success: true; value?: T } | { success: false; error: string };

async function context() {
    // Every active member, the therapist and the financial profile included: each person handles only their own phones and choices.
    return requireSessionContext({ allowOwnAgendaOnly: true, allowBillingOnly: true });
}

export async function getMyAlerts(): Promise<MyAlertsView> {
    const { organizationId, userId } = await context();
    const [settings, notes, publicKey] = await Promise.all([
        AgendaAlertService.settings(organizationId), SessionNoteService.settings(organizationId), AgendaAlertService.publicKey(),
    ]);
    const [preferences, devices] = await Promise.all([
        AgendaAlertService.preferences(organizationId, userId, settings), AgendaAlertService.devices(organizationId, userId),
    ]);
    return {
        enabled: settings.enabled,
        linked: Object.values(notes.professionalUsers).includes(userId.toLowerCase()),
        publicKey,
        offered: settings.kinds,
        preferences,
        devices,
    };
}

export async function subscribeThisDevice(subscription: unknown): Promise<Result<PushDevice[]>> {
    const { organizationId, userId } = await context();
    const settings = await AgendaAlertService.settings(organizationId);
    if (!settings.enabled) return { success: false, error: 'A clínica desligou os alertas no celular.' };
    const agent = (await headers()).get('user-agent');
    const ok = await AgendaAlertService.subscribe(organizationId, userId, subscription, agent);
    if (!ok) return { success: false, error: 'Este aparelho não aceitou os alertas. Tente de novo.' };
    await AgendaAlertService.sendTest(organizationId, userId).catch(() => 0);
    return { success: true, value: await AgendaAlertService.devices(organizationId, userId) };
}

export async function removeMyDevice(target: { id?: string; endpoint?: string }): Promise<Result<PushDevice[]>> {
    const { organizationId, userId } = await context();
    const id = typeof target?.id === 'string' && /^[0-9a-f-]{36}$/i.test(target.id) ? target.id : undefined;
    const endpoint = typeof target?.endpoint === 'string' && target.endpoint.length <= 1000 ? target.endpoint : undefined;
    await AgendaAlertService.unsubscribe(organizationId, userId, { id, endpoint });
    return { success: true, value: await AgendaAlertService.devices(organizationId, userId) };
}

export async function saveMyAlertPreferences(input: unknown): Promise<Result<AgendaAlertPreferences>> {
    const { organizationId, userId } = await context();
    const value = await AgendaAlertService.savePreferences(organizationId, userId, input);
    return value ? { success: true, value } : { success: false, error: 'Não foi possível salvar.' };
}

export async function sendMyTestAlert(): Promise<Result<number>> {
    const { organizationId, userId } = await context();
    const sent = await AgendaAlertService.sendTest(organizationId, userId).catch(() => 0);
    return sent ? { success: true, value: sent } : { success: false, error: 'Nenhum aparelho recebeu. Ligue os alertas neste celular de novo.' };
}
