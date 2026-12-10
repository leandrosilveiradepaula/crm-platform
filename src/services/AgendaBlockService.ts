import { createAdminClient } from '@/lib/supabase/admin';
import { cleanConflicts, type AgendaBlockConflict, type AgendaBlockView } from '@/config/agenda-blocks';

type Row = {
    id: string; professional_id: string; professional_name: string; starts_at: string; ends_at: string; all_day: boolean;
    reason: string | null; note: string | null; conflicts: unknown; conflicts_resolved_at: string | null;
};
const COLUMNS = 'id,professional_id,professional_name,starts_at,ends_at,all_day,reason,note,conflicts,conflicts_resolved_at';
const LIMIT = 2000;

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
    /** Closed periods that touch [from, to), optionally of some professionals only. Throws when unavailable. */
    static async between(organizationId: string, from: string, to: string,
        options: { professionalIds?: string[]; withNote?: (professionalId: string) => boolean } = {}): Promise<AgendaBlockView[]> {
        const supabase = createAdminClient();
        let query = supabase.from('agenda_blocks').select(COLUMNS)
            .eq('organization_id', organizationId).lt('starts_at', to).gt('ends_at', from);
        if (options.professionalIds) query = query.in('professional_id', options.professionalIds);
        const { data, error } = await query.order('starts_at', { ascending: true }).limit(LIMIT);
        if (error) throw new Error('AGENDA_BLOCKS_UNAVAILABLE');
        return ((data || []) as Row[]).map((row) => view(row, options.withNote ?? (() => false)));
    }

    /** Periods of one professional still to come (or running), soonest first, for "Minha agenda". */
    static async upcoming(organizationId: string, professionalId: string, now: number, withNote: boolean): Promise<AgendaBlockView[]> {
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('agenda_blocks').select(COLUMNS)
            .eq('organization_id', organizationId).eq('professional_id', professionalId).gt('ends_at', new Date(now).toISOString())
            .order('starts_at', { ascending: true }).limit(100);
        if (error) throw new Error('AGENDA_BLOCKS_UNAVAILABLE');
        return ((data || []) as Row[]).map((row) => view(row, () => withNote));
    }

    static async create(organizationId: string, input: {
        professionalId: string; professionalName: string; start: string; end: string; allDay: boolean;
        reason: string | null; note: string | null; conflicts: AgendaBlockConflict[]; userId: string;
    }): Promise<AgendaBlockView> {
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('agenda_blocks').insert([{
            organization_id: organizationId, professional_id: input.professionalId, professional_name: input.professionalName.slice(0, 80),
            starts_at: input.start, ends_at: input.end, all_day: input.allDay, reason: input.reason, note: input.note,
            conflicts: input.conflicts, created_by: input.userId,
        }]).select(COLUMNS).single();
        if (error || !data) throw new Error('Não foi possível fechar o horário.');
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
        return !error && Boolean(data?.length);
    }

    /** Closed periods with patients still to sort out, for the reception's "Hoje". */
    static async pendingConflicts(organizationId: string, now: number): Promise<AgendaBlockView[]> {
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('agenda_blocks').select(COLUMNS)
            .eq('organization_id', organizationId).is('conflicts_resolved_at', null).neq('conflicts', '[]')
            .gt('ends_at', new Date(now).toISOString()).order('starts_at', { ascending: true }).limit(50);
        if (error) throw new Error('AGENDA_BLOCKS_UNAVAILABLE');
        return ((data || []) as Row[]).map((row) => view(row, () => false)).filter((block) => block.conflicts.length > 0);
    }

    /** The reception says the patients of a closed period were sorted out. */
    static async resolveConflicts(organizationId: string, blockId: string, userId: string): Promise<boolean> {
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('agenda_blocks')
            .update({ conflicts_resolved_at: new Date().toISOString(), conflicts_resolved_by: userId })
            .eq('id', blockId).eq('organization_id', organizationId).select('id');
        return !error && Boolean(data?.length);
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
    }
}
