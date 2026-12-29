import { createAdminClient } from '@/lib/supabase/admin';
import { AlertService } from './AlertService';
import { AGENDA_BLOCK_LIMITS, cleanConflicts, type AgendaBlockConflict, type AgendaBlockView } from '@/config/agenda-blocks';

type Row = {
    id: string; professional_id: string; professional_name: string; starts_at: string; ends_at: string; all_day: boolean;
    reason: string | null; note: string | null; conflicts: unknown; conflicts_resolved_at: string | null;
};
const COLUMNS = 'id,professional_id,professional_name,starts_at,ends_at,all_day,reason,note,conflicts,conflicts_resolved_at';
const LIMIT = 2000;
/** Periods one professional may keep ahead: the same number "Minha agenda" lists, so none is out of reach. */
const MAX_UPCOMING_PER_PROFESSIONAL = 100;

/** Before the migration is applied the table does not exist: there is nothing closed yet. */
const missingTable = (error: { code?: string } | null) => error?.code === '42P01' || error?.code === 'PGRST205';

const conflictKey = (item: AgendaBlockConflict) => item.appointmentId ?? `${item.start}|${item.leadId ?? ''}|${item.name}`;

/** Both lists without repeats, soonest first, within the limit kept per period. */
export function mergeConflicts(current: AgendaBlockConflict[], found: AgendaBlockConflict[]): AgendaBlockConflict[] {
    const seen = new Set(current.map(conflictKey));
    const added = found.filter((item) => !seen.has(conflictKey(item)) && seen.add(conflictKey(item)));
    if (!added.length) return current;
    // Keep every existing patient even when earlier appointments arrive after the first close.
    const available = AGENDA_BLOCK_LIMITS.conflicts - current.length;
    return [...current, ...added.slice(0, available)].sort((a, b) => a.start.localeCompare(b.start));
}

const view = (row: Row, withNote: (professionalId: string) => boolean): AgendaBlockView => ({
    id: row.id,
    professionalId: row.professional_id,
    professionalName: row.professional_name,
    start: row.starts_at,
    end: row.ends_at,
    allDay: row.all_day,
    reason: row.reason,
    note: withNote(row.professional_id) ? row.note : null,
    conflicts: cleanConflicts(row.conflicts),
    conflictsResolved: Boolean(row.conflicts_resolved_at),
});

/**
 * Periods closed by professionals ("fechar horário"). Kept only in the CRM,
 * whatever the official agenda. The admin client bypasses RLS, so every
 * statement filters by the caller's organization; callers check who may see
 * or change which professional. The private note is left out unless the
 * caller says the reader is linked to that professional.
 */
export class AgendaBlockService {
    /**
     * Closed periods that touch [from, to), optionally of some professionals only.
     * No table yet (migration pending) means nothing is closed; any other failure,
     * or more periods than can be read, throws so the time is never offered by mistake.
     */
    static async between(organizationId: string, from: string, to: string,
        options: { professionalIds?: string[]; withNote?: (professionalId: string) => boolean } = {}): Promise<AgendaBlockView[]> {
        const supabase = createAdminClient();
        let query = supabase.from('agenda_blocks').select(COLUMNS)
            .eq('organization_id', organizationId).lt('starts_at', to).gt('ends_at', from);
        if (options.professionalIds) query = query.in('professional_id', options.professionalIds);
        const { data, error } = await query.order('starts_at', { ascending: true }).limit(LIMIT + 1);
        if (error) {
            if (missingTable(error)) return [];
            throw new Error('AGENDA_BLOCKS_UNAVAILABLE');
        }
        if ((data || []).length > LIMIT) throw new Error('AGENDA_BLOCKS_UNAVAILABLE');
        return ((data || []) as Row[]).map((row) => view(row, options.withNote ?? (() => false)));
    }

    /** Periods of one professional still to come (or running), soonest first, for "Minha agenda". */
    static async upcoming(organizationId: string, professionalId: string, now: number, withNote: boolean): Promise<AgendaBlockView[]> {
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('agenda_blocks').select(COLUMNS)
            .eq('organization_id', organizationId).eq('professional_id', professionalId).gt('ends_at', new Date(now).toISOString())
            .order('starts_at', { ascending: true }).limit(MAX_UPCOMING_PER_PROFESSIONAL);
        if (error) {
            if (missingTable(error)) return [];
            throw new Error('AGENDA_BLOCKS_UNAVAILABLE');
        }
        return ((data || []) as Row[]).map((row) => view(row, () => withNote));
    }

    static async create(organizationId: string, input: {
        professionalId: string; professionalName: string; start: string; end: string; allDay: boolean;
        reason: string | null; note: string | null; conflicts: AgendaBlockConflict[]; userId: string;
    }): Promise<AgendaBlockView> {
        const supabase = createAdminClient();
        // The same period closed twice is kept once, and one professional keeps a bounded number ahead.
        const { data: same } = await supabase.from('agenda_blocks').select(COLUMNS)
            .eq('organization_id', organizationId).eq('professional_id', input.professionalId)
            .eq('starts_at', input.start).eq('ends_at', input.end).limit(1);
        if (same?.length) {
            // The period is already closed: patients found now (booked since, e.g. straight in the official agenda) join its warning.
            const existing = same[0] as Row;
            const merged = mergeConflicts(cleanConflicts(existing.conflicts), input.conflicts);
            if (merged.length === cleanConflicts(existing.conflicts).length) return view(existing, () => true);
            const { data: updated, error: updateError } = await supabase.from('agenda_blocks')
                .update({ conflicts: merged, conflicts_resolved_at: null, conflicts_resolved_by: null })
                .eq('id', existing.id).eq('organization_id', organizationId).select(COLUMNS).single();
            if (updateError || !updated) throw new Error('Não foi possível fechar o horário.');
            // New patients joined a period whose warning had been sorted out: the reception is told again.
            await AlertService.tryRaise(organizationId, 'agenda_closed', { ref: existing.id });
            return view(updated as Row, () => true);
        }
        const { count } = await supabase.from('agenda_blocks').select('id', { count: 'exact', head: true })
            .eq('organization_id', organizationId).eq('professional_id', input.professionalId).gt('ends_at', new Date().toISOString());
        if ((count ?? 0) >= MAX_UPCOMING_PER_PROFESSIONAL) throw new Error('Esse profissional já tem muitos períodos fechados. Abra alguns antes de fechar outro.');
        const { data, error } = await supabase.from('agenda_blocks').insert([{
            organization_id: organizationId, professional_id: input.professionalId, professional_name: input.professionalName.slice(0, 80),
            starts_at: input.start, ends_at: input.end, all_day: input.allDay, reason: input.reason, note: input.note,
            conflicts: input.conflicts, created_by: input.userId,
        }]).select(COLUMNS).single();
        if (error || !data) throw new Error('Não foi possível fechar o horário.');
        // Patients were already booked in the closed period: the reception sorts them out (alert center and Hoje).
        if (input.conflicts.length > 0) await AlertService.tryRaise(organizationId, 'agenda_closed', { ref: (data as Row).id });
        return view(data as Row, () => true);
    }

    static async professionalOf(organizationId: string, blockId: string): Promise<string | null> {
        const supabase = createAdminClient();
        const { data } = await supabase.from('agenda_blocks').select('professional_id')
            .eq('id', blockId).eq('organization_id', organizationId).maybeSingle();
        return (data as { professional_id: string } | null)?.professional_id ?? null;
    }

    /** Opens the period again: its time is free to be offered. */
    static async remove(organizationId: string, blockId: string): Promise<boolean> {
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('agenda_blocks').delete()
            .eq('id', blockId).eq('organization_id', organizationId).select('id');
        const removed = !error && Boolean(data?.length);
        if (removed) await AlertService.tryResolve(organizationId, 'agenda_closed', [blockId]);
        return removed;
    }

    /** Closed periods with patients still to sort out, for the reception's "Hoje". */
    static async pendingConflicts(organizationId: string, now: number): Promise<AgendaBlockView[]> {
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('agenda_blocks').select(COLUMNS)
            .eq('organization_id', organizationId).is('conflicts_resolved_at', null).neq('conflicts', '[]')
            .gt('ends_at', new Date(now).toISOString()).order('starts_at', { ascending: true }).limit(50);
        if (error) {
            if (missingTable(error)) return [];
            throw new Error('AGENDA_BLOCKS_UNAVAILABLE');
        }
        return ((data || []) as Row[]).map((row) => view(row, () => false)).filter((block) => block.conflicts.length > 0);
    }

    /** The reception says the patients of a closed period were sorted out. */
    static async resolveConflicts(organizationId: string, blockId: string, userId: string): Promise<boolean> {
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('agenda_blocks')
            .update({ conflicts_resolved_at: new Date().toISOString(), conflicts_resolved_by: userId })
            .eq('id', blockId).eq('organization_id', organizationId).select('id');
        const resolved = !error && Boolean(data?.length);
        if (resolved) await AlertService.tryResolve(organizationId, 'agenda_closed', [blockId]);
        return resolved;
    }

    /**
     * A fixed weekly date that falls in a closed period is not booked; the
     * patient goes to the period's warning so the reception tells them.
     */
    static async addConflict(organizationId: string, blockId: string, conflict: AgendaBlockConflict): Promise<void> {
        const supabase = createAdminClient();
        const { data } = await supabase.from('agenda_blocks').select('conflicts').eq('id', blockId).eq('organization_id', organizationId).maybeSingle();
        if (!data) return;
        const current = cleanConflicts((data as { conflicts: unknown }).conflicts);
        if (current.some((item) => item.start === conflict.start && item.leadId === conflict.leadId)) return;
        await supabase.from('agenda_blocks').update({ conflicts: [...current, conflict].sort((a, b) => a.start.localeCompare(b.start)), conflicts_resolved_at: null, conflicts_resolved_by: null })
            .eq('id', blockId).eq('organization_id', organizationId);
        await AlertService.tryRaise(organizationId, 'agenda_closed', { ref: blockId });
    }
}
