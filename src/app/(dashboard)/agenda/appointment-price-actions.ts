'use server';

import { requirePermission } from '@/lib/server-authorization';
import { AppointmentPriceService, type AppointmentPriceView } from '@/services/AppointmentPriceService';

type Result<T> = { success: true; value: T } | { success: false; error: string };
const isId = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f-]{36}$/i.test(value);

export async function getAppointmentPrice(appointmentId: string): Promise<Result<AppointmentPriceView>> {
    try {
        const { organizationId } = await requirePermission('leads:edit');
        if (!isId(appointmentId)) return { success: false, error: 'Consulta inválida.' };
        return { success: true, value: await AppointmentPriceService.view(organizationId, appointmentId) };
    } catch {
        return { success: false, error: 'Não foi possível carregar o valor desta consulta.' };
    }
}

export async function recordAppointmentPrice(appointmentId: string, key: unknown, amountCents: unknown, clinicSessionPriceCents: unknown, expectedRevision: unknown, expectedServiceId: unknown, expectedPatientId: unknown): Promise<Result<null>> {
    try {
        const { organizationId, userId } = await requirePermission('leads:edit');
        if (!isId(appointmentId)) return { success: false, error: 'Consulta inválida.' };
        await AppointmentPriceService.record(organizationId, appointmentId, userId, key, amountCents, clinicSessionPriceCents, expectedRevision, expectedServiceId, expectedPatientId);
        return { success: true, value: null };
    } catch (error) {
        const message = error instanceof Error ? error.message : '';
        if (message === 'STALE_APPOINTMENT_PRICE' || message === 'PRICE_CHANGED') {
            return { success: false, error: 'O valor ou o cadastro mudou. Atualize os dados antes de confirmar.' };
        }
        return { success: false, error: 'Não foi possível registrar o valor da consulta.' };
    }
}
