'use server';

import { requirePermission } from '@/lib/server-authorization';
import type { AppointmentPlanView, PlanPendingItem } from '@/config/patient-health-plan';
import { AppointmentPlanService } from '@/services/AppointmentPlanService';

type Result<T> = { success: true; value: T } | { success: false; error: string };
const isId = (value: unknown): value is string => typeof value === 'string' && /^[0-9a-f-]{36}$/i.test(value);
const fail = (error: unknown, fallback: string): { success: false; error: string } => ({ success: false, error: error instanceof Error && error.message ? error.message : fallback });

/** The plan rules of an appointment (token, limit, carência, missing data). Null when the patient has no plan. */
export async function getAppointmentPlan(appointmentId: string): Promise<Result<AppointmentPlanView | null>> {
    try {
        const { organizationId } = await requirePermission('leads:edit');
        if (!isId(appointmentId)) return { success: false, error: 'Consulta inválida.' };
        return { success: true, value: await AppointmentPlanService.view(organizationId, appointmentId) };
    } catch (error) {
        return fail(error, 'Não foi possível carregar o plano desta consulta.');
    }
}

export async function recordAppointmentToken(appointmentId: string, token: unknown): Promise<Result<null>> {
    try {
        const { organizationId, userId } = await requirePermission('leads:edit');
        if (!isId(appointmentId)) return { success: false, error: 'Consulta inválida.' };
        await AppointmentPlanService.recordToken(organizationId, userId, appointmentId, token);
        return { success: true, value: null };
    } catch (error) {
        return fail(error, 'Não foi possível registrar o token.');
    }
}

export async function confirmAppointmentParticular(appointmentId: string, reason: unknown): Promise<Result<null>> {
    try {
        const { organizationId, userId } = await requirePermission('leads:edit');
        if (!isId(appointmentId)) return { success: false, error: 'Consulta inválida.' };
        await AppointmentPlanService.confirmParticular(organizationId, userId, appointmentId, reason);
        return { success: true, value: null };
    } catch (error) {
        return fail(error, 'Não foi possível confirmar o atendimento particular.');
    }
}

export async function clearAppointmentParticular(appointmentId: string): Promise<Result<null>> {
    try {
        const { organizationId } = await requirePermission('leads:edit');
        if (!isId(appointmentId)) return { success: false, error: 'Consulta inválida.' };
        await AppointmentPlanService.clearParticular(organizationId, appointmentId);
        return { success: true, value: null };
    } catch (error) {
        return fail(error, 'Não foi possível desfazer a confirmação.');
    }
}

/** Consultations of patients with a plan that still need a token, a decision or data (two weeks back to thirty days ahead). */
export async function getPlanPendencies(): Promise<Result<PlanPendingItem[]>> {
    try {
        const { organizationId } = await requirePermission('leads:edit');
        return { success: true, value: await AppointmentPlanService.pendingList(organizationId) };
    } catch (error) {
        return fail(error, 'Não foi possível carregar as pendências dos planos.');
    }
}
