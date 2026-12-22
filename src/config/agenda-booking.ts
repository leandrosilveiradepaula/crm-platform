import type { Slot } from './scheduling';

/** Select the exact professional and instant chosen in the agenda, if the service still offers it. */
export function preferredAgendaSlot(slots: readonly Slot[], preferred: { professionalId: string; start: string }): Slot | null {
    const instant = Date.parse(preferred.start);
    if (!Number.isFinite(instant)) return null;
    return slots.find((slot) => slot.professionalId === preferred.professionalId && Date.parse(slot.start) === instant) ?? null;
}
