'use server';

import { requireSessionContext } from '@/lib/auth-server';
import { AlertService, type MyAlerts } from '@/services/AlertService';

type Result = { success: true } | { success: false; error: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Every active member (the therapist and the finance profile included) reads the alerts addressed to them. */
async function context() {
    return requireSessionContext({ allowOwnAgendaOnly: true, allowBillingOnly: true });
}

export async function loadAlertCenter(): Promise<MyAlerts> {
    const { organizationId, userId, role } = await context();
    return AlertService.mine(organizationId, userId, role ?? null);
}

export async function markAlertsSeen(ids: string[]): Promise<Result> {
    const { organizationId, userId } = await context();
    const clean = (Array.isArray(ids) ? ids : []).filter((id) => typeof id === 'string' && UUID.test(id)).slice(0, 100);
    await AlertService.markSeen(organizationId, userId, clean);
    return { success: true };
}

export async function handleAlert(id: string): Promise<Result> {
    const { organizationId, userId, role } = await context();
    if (typeof id !== 'string' || !UUID.test(id)) return { success: false, error: 'Alerta inválido.' };
    const done = await AlertService.handle(organizationId, userId, role ?? null, id);
    return done ? { success: true } : { success: false, error: 'Este alerta já foi tratado ou não é do seu perfil.' };
}
