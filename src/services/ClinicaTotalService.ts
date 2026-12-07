import { createAdminClient } from '@/lib/supabase/admin';
import { isSecretBoxReady, openSecret, sealSecret } from '@/lib/secret-box';
import {
    CLINICA_TOTAL_BASE_URL, CLINICA_TOTAL_PAGE_SIZE, CLINICA_TOTAL_WEEKS_AROUND, clinicaTotalAppointments, clinicaTotalDateRange, clinicaTotalFreeWindows, clinicaTotalKeyHint,
    clinicaTotalProfessionals, clinicaTotalSlotKinds, type ClinicaTotalAgendaRow, type ClinicaTotalConnectionView, type ClinicaTotalHourRow, type ClinicaTotalProfessional,
} from '@/config/clinica-total';
import type { AgendaAppointment, FreeWindow } from '@/config/agenda';
import type { SchedulingSettings } from '@/config/scheduling';

type Row = {
    api_key_ciphertext: string | null; api_key_hint: string | null;
    last_test_at: string | null; last_test_ok: boolean | null; last_test_message: string | null;
};
const COLUMNS = 'api_key_ciphertext,api_key_hint,last_test_at,last_test_ok,last_test_message';
const TIMEOUT_MS = 20_000;
const MAX_PAGES = 10;

export class ClinicaTotalError extends Error {
    constructor(public readonly status: number | null, message: string) { super(message); }
}

/** The answer of the Clínica Total in words the team can act on; never the raw error. */
export function describeClinicaTotalError(error: unknown): string {
    if (error instanceof ClinicaTotalError) {
        if (error.status === 401 || error.status === 403) return 'O Clínica Total recusou a chave. Confira com o suporte se ela está correta e ativa.';
        if (error.status === 429) return 'O Clínica Total pediu para esperar um pouco. Tente de novo em alguns minutos.';
        if (error.status === null) return 'Não foi possível falar com o Clínica Total agora. Tente de novo.';
        return `O Clínica Total respondeu com erro ${error.status}.`;
    }
    if (error instanceof Error && error.message === 'NO_KEY') return 'Salve a chave do Clínica Total antes.';
    if (error instanceof Error && error.message === 'SEALED') return 'Não foi possível abrir a chave salva. Salve a chave de novo.';
    return 'Falha inesperada ao falar com o Clínica Total.';
}

/**
 * Read-only connection to the Clínica Total. The key is sealed before it is
 * stored and never goes back to the browser; the admin client bypasses RLS,
 * so every statement is keyed by organization. Only GET requests: booking,
 * cancelling and attendance stay in the Clínica Total until the team tests
 * them together.
 */
export class ClinicaTotalService {
    private static async row(organizationId: string): Promise<Row | null> {
        const supabase = createAdminClient();
        const { data, error } = await supabase.from('clinica_total_connection').select(COLUMNS)
            .eq('organization_id', organizationId).maybeSingle();
        if (error) throw new Error('Não foi possível carregar a conexão com o Clínica Total.');
        return (data as Row | null) ?? null;
    }

    static async getView(organizationId: string): Promise<ClinicaTotalConnectionView> {
        const row = await ClinicaTotalService.row(organizationId);
        return {
            hasKey: Boolean(row?.api_key_ciphertext),
            keyHint: row?.api_key_ciphertext ? row.api_key_hint : null,
            encryptionReady: isSecretBoxReady(),
            lastTest: row?.last_test_at ? { at: row.last_test_at, ok: Boolean(row.last_test_ok), message: row.last_test_message || '' } : null,
        };
    }

    static async connected(organizationId: string): Promise<boolean> {
        return Boolean((await ClinicaTotalService.row(organizationId).catch(() => null))?.api_key_ciphertext);
    }

    static async saveKey(organizationId: string, userId: string, apiKey: string) {
        const key = apiKey.trim();
        const supabase = createAdminClient();
        const { error } = await supabase.from('clinica_total_connection').upsert({
            organization_id: organizationId, api_key_ciphertext: sealSecret(key), api_key_hint: clinicaTotalKeyHint(key),
            last_test_at: null, last_test_ok: null, last_test_message: null, updated_by: userId, updated_at: new Date().toISOString(),
        }, { onConflict: 'organization_id' });
        if (error) throw new Error('Não foi possível salvar a chave.');
    }

    static async removeKey(organizationId: string, userId: string) {
        const supabase = createAdminClient();
        const { error } = await supabase.from('clinica_total_connection').update({
            api_key_ciphertext: null, api_key_hint: null, last_test_at: null, last_test_ok: null, last_test_message: null,
            updated_by: userId, updated_at: new Date().toISOString(),
        }).eq('organization_id', organizationId);
        if (error) throw new Error('Não foi possível remover a chave.');
    }

    private static async key(organizationId: string): Promise<string> {
        const row = await ClinicaTotalService.row(organizationId);
        if (!row?.api_key_ciphertext) throw new Error('NO_KEY');
        try { return openSecret(row.api_key_ciphertext); } catch { throw new Error('SEALED'); }
    }

    /** One GET to the API. Paths are the documented ones only. */
    private static async get(apiKey: string, path: 'agenda' | 'pessoa' | 'profissional_horario/', params: Record<string, string>): Promise<unknown[]> {
        const url = new URL(`${CLINICA_TOTAL_BASE_URL}/${path}`);
        for (const [name, value] of Object.entries(params)) url.searchParams.set(name, value);
        let response: Response;
        try {
            response = await fetch(url, { method: 'GET', headers: { Apikey: apiKey, Accept: 'application/json' }, cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS) });
        } catch {
            throw new ClinicaTotalError(null, 'unreachable');
        }
        if (!response.ok) throw new ClinicaTotalError(response.status, 'http');
        const body = await response.json().catch(() => null) as { content?: unknown } | unknown[] | null;
        const list = Array.isArray(body) ? body : Array.isArray((body as { content?: unknown } | null)?.content) ? (body as { content: unknown[] }).content : null;
        if (!list) throw new ClinicaTotalError(response.status, 'shape');
        return list;
    }

    /** Every page of a list (pagina starts at 1). */
    private static async all(apiKey: string, path: 'agenda' | 'pessoa' | 'profissional_horario/', params: Record<string, string>): Promise<unknown[]> {
        const rows: unknown[] = [];
        for (let page = 1; page <= MAX_PAGES; page++) {
            const batch = await ClinicaTotalService.get(apiKey, path, { ...params, pagina: String(page), itens_por_pagina: String(CLINICA_TOTAL_PAGE_SIZE) });
            rows.push(...batch);
            if (batch.length < CLINICA_TOTAL_PAGE_SIZE) break;
        }
        return rows;
    }

    /** Reads the professionals with the saved key and records the result. */
    static async test(organizationId: string): Promise<{ ok: boolean; message: string }> {
        let result: { ok: boolean; message: string };
        try {
            const list = await ClinicaTotalService.professionals(organizationId);
            result = { ok: true, message: `Conexão funcionando: ${list.length} ${list.length === 1 ? 'profissional encontrado' : 'profissionais encontrados'}.` };
        } catch (error) {
            result = { ok: false, message: describeClinicaTotalError(error) };
        }
        const supabase = createAdminClient();
        await supabase.from('clinica_total_connection').update({
            last_test_at: new Date().toISOString(), last_test_ok: result.ok, last_test_message: result.message,
        }).eq('organization_id', organizationId);
        return result;
    }

    /** Only active professionals: the inactive ones stay out of the list to link. */
    static async professionals(organizationId: string): Promise<ClinicaTotalProfessional[]> {
        const apiKey = await ClinicaTotalService.key(organizationId);
        return clinicaTotalProfessionals(await ClinicaTotalService.all(apiKey, 'pessoa', { pessoa_profissional: 'S', ativo: 'S' }));
    }

    /**
     * Appointments and free slots between two instants, in the shape of the
     * CRM agenda. `professionalIds` limits to those CRM professionals (each
     * needs its Clínica Total code); none linked gives an empty day.
     */
    static async agenda(organizationId: string, settings: Pick<SchedulingSettings, 'timeZone' | 'professionals'>, from: string, to: string,
        options: { professionalIds?: string[]; free?: boolean; now?: number } = {}): Promise<{ appointments: AgendaAppointment[]; free: FreeWindow[] }> {
        const range = clinicaTotalDateRange(from, to, settings.timeZone);
        if (!range) return { appointments: [], free: [] };
        let codes: number[] | null = null;
        if (options.professionalIds) {
            codes = settings.professionals.filter((item) => options.professionalIds!.includes(item.id) && item.clinicaTotalId).map((item) => item.clinicaTotalId!);
            if (!codes.length) return { appointments: [], free: [] };
        }
        const apiKey = await ClinicaTotalService.key(organizationId);
        const filters: Record<string, string> = codes?.length === 1 ? { codigo_profissional: String(codes[0]) } : {};
        const start = Date.parse(from);
        const end = Date.parse(to);
        // With free slots, the booked ones of the weeks around tell a one-off hole from a time free every week.
        const around = CLINICA_TOTAL_WEEKS_AROUND * 7 * 86_400_000;
        const bookedRange = options.free ? clinicaTotalDateRange(new Date(start - around).toISOString(), new Date(end + around).toISOString(), settings.timeZone) ?? range : range;
        const [hours, booked, open] = await Promise.all([
            ClinicaTotalService.all(apiKey, 'profissional_horario/', filters) as Promise<ClinicaTotalHourRow[]>,
            ClinicaTotalService.all(apiKey, 'agenda', { ...bookedRange, ...filters, agendados: 'S' }) as Promise<ClinicaTotalAgendaRow[]>,
            options.free ? ClinicaTotalService.all(apiKey, 'agenda', { ...range, ...filters, agendados: 'N' }) as Promise<ClinicaTotalAgendaRow[]> : Promise.resolve([]),
        ]);
        const context = { timeZone: settings.timeZone, hours, professionals: settings.professionals };
        const within = (item: { start: string }) => { const at = Date.parse(item.start); return at >= start && at < end; };
        const keep = (row: ClinicaTotalAgendaRow) => !codes || codes.includes(row.codigo_profissional);
        const all = clinicaTotalAppointments(booked.filter(keep), context);
        const free = clinicaTotalFreeWindows(open.filter(keep), context, options.now ?? Date.now()).filter(within);
        return {
            appointments: all.filter(within),
            free: clinicaTotalSlotKinds(free, all, settings.timeZone),
        };
    }
}
