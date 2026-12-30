import { createAdminClient } from '@/lib/supabase/admin';
import { inQuietHours } from '@/config/alert-center';
import {
    formatSlotTime, isAppointmentModality, isAppointmentPlace, sessionPlaceOf, slotRef,
    type AppointmentModality, type AppointmentPlace, type SchedulingSettings,
} from '@/config/scheduling';
import {
    OFFER_BLOCK_LABELS, OFFER_BUTTON_TITLE, OFFER_TEXTS, WAITLIST_OFFER_MAX, isOfferAcceptance, offerReplyId, offerTemplateValues, offerText,
    parseOfferReplyId, waitlistAcceptsTime, waitlistForTime, type OfferBlock, type OfferCandidate, type OpenSlotView,
} from '@/config/waitlist';
import { AlertService } from './AlertService';
import { LeadService } from './LeadService';
import { SchedulingService } from './SchedulingService';
import { WaitlistService } from './WaitlistService';
import { WhatsAppService } from './WhatsAppService';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLOT_COLUMNS = 'id,professional_id,professional_name,service_id,service_name,starts_at,ends_at,modality,place,status';
const OFFER_COLUMNS = 'id,slot_id,entry_id,lead_id,conversation_id,status,created_at';
const DEFAULT_MINUTES = 50;
/** An answer in words counts only for an offer this recent. */
const WORDS_VALID_MS = 24 * 3_600_000;

interface SlotRow {
    id: string; professional_id: string; professional_name: string; service_id: string | null; service_name: string | null;
    starts_at: string; ends_at: string; modality: string | null; place: string | null; status: string;
}
interface OfferRow { id: string; slot_id: string; entry_id: string; lead_id: string; conversation_id: string | null; status: string; created_at: string }

/** The slot as the scheduling code wants it: instants in the exact ISO form of a slot reference. */
const slotStart = (row: Pick<SlotRow, 'starts_at'>) => new Date(row.starts_at).toISOString();
const slotEnd = (row: Pick<SlotRow, 'ends_at'>) => new Date(row.ends_at).toISOString();

export type OfferSendResult =
    | { ok: true; results: Array<{ leadName: string; ok: boolean; message?: string }> }
    | { ok: false; message: string };

/**
 * A freed time becomes an open slot and an alert for the Recepção, who picks up to three people of the
 * waiting list to offer it to. The first to accept is booked by the normal booking; nothing is reserved
 * meanwhile. Server-only: callers check `leads:edit`.
 */
export class WaitlistOfferService {
    /** A time opened: remember it and alert the team when someone on the list fits. Returns how many fit. */
    static async offerFreedTime(organizationId: string, settings: SchedulingSettings,
        time: { professionalId?: string | null; start: string; end?: string | null; serviceId?: string | null; serviceName: string; professionalName: string; modality?: string | null; place?: string | null },
        exceptLeadId: string | null, now = Date.now()): Promise<number> {
        if (settings.provider !== 'crm' || !time.professionalId || Date.parse(time.start) <= now) return 0;
        const entries = await WaitlistService.list(organizationId).catch(() => []);
        const fits = waitlistForTime(entries.filter((entry) => entry.leadId !== exceptLeadId),
            { professionalId: time.professionalId, start: time.start, end: time.end }, settings);
        if (!fits.length) return 0;
        const service = settings.services.find((item) => item.id === time.serviceId) ?? settings.services.find((item) => item.name === time.serviceName);
        const minutes = service?.durationMinutes ?? DEFAULT_MINUTES;
        const end = time.end ?? new Date(Date.parse(time.start) + minutes * 60_000).toISOString();
        const { data, error } = await createAdminClient().from('waitlist_open_slots').upsert({
            organization_id: organizationId, professional_id: time.professionalId, professional_name: time.professionalName.slice(0, 80),
            service_id: service?.id ?? null, service_name: time.serviceName.slice(0, 80) || null, starts_at: new Date(time.start).toISOString(), ends_at: new Date(end).toISOString(),
            modality: isAppointmentModality(time.modality) ? time.modality : null, place: isAppointmentPlace(time.place) ? time.place : null,
            status: 'open', closed_at: null,
        }, { onConflict: 'organization_id,professional_id,starts_at' }).select('id').single();
        if (!error && data) await AlertService.tryRaise(organizationId, 'waitlist_slot_open', { ref: (data as { id: string }).id });
        return fits.length;
    }

    /** A time was booked (by anyone): its slot closes, the offers still waiting are filled and the alert goes. Never throws. */
    static async slotTaken(organizationId: string, professionalId: string, startIso: string): Promise<void> {
        try {
            const supabase = createAdminClient();
            const now = new Date().toISOString();
            const { data } = await supabase.from('waitlist_open_slots').update({ status: 'closed', closed_at: now })
                .eq('organization_id', organizationId).eq('professional_id', professionalId).eq('starts_at', startIso).eq('status', 'open').select('id');
            const ids = ((data || []) as Array<{ id: string }>).map((row) => row.id);
            if (!ids.length) return;
            await supabase.from('waitlist_offers').update({ status: 'filled', answered_at: now })
                .eq('organization_id', organizationId).in('slot_id', ids).eq('status', 'sent');
            await AlertService.resolve(organizationId, 'waitlist_slot_open', ids);
        } catch { /* the booking already happened */ }
    }

    private static async slot(organizationId: string, slotId: string): Promise<SlotRow | null> {
        if (!UUID.test(slotId)) return null;
        const { data } = await createAdminClient().from('waitlist_open_slots').select(SLOT_COLUMNS)
            .eq('organization_id', organizationId).eq('id', slotId).maybeSingle();
        return (data as SlotRow | null) ?? null;
    }

    /** Open times with someone on the list who fits, soonest first. */
    static async openSlots(organizationId: string, settings: SchedulingSettings, now = Date.now()): Promise<OpenSlotView[]> {
        if (settings.provider !== 'crm') return [];
        const { data, error } = await createAdminClient().from('waitlist_open_slots').select(SLOT_COLUMNS)
            .eq('organization_id', organizationId).eq('status', 'open').gt('starts_at', new Date(now).toISOString())
            .order('starts_at', { ascending: true }).limit(30);
        if (error) throw new Error('Não foi possível carregar as vagas abertas.');
        const entries = await WaitlistService.list(organizationId);
        return ((data || []) as SlotRow[]).flatMap((row) => {
            const fits = waitlistForTime(entries, { professionalId: row.professional_id, start: slotStart(row), end: slotEnd(row) }, settings).length;
            return fits ? [{ id: row.id, professionalName: row.professional_name, serviceName: row.service_name, start: slotStart(row), end: slotEnd(row), fits }] : [];
        });
    }

    /** Who of the list can receive this slot now, in arrival order, each with the reason when not. */
    static async candidates(organizationId: string, settings: SchedulingSettings, slotId: string, now = Date.now()):
        Promise<{ slot: OpenSlotView; candidates: OfferCandidate[] } | null> {
        const row = await WaitlistOfferService.slot(organizationId, slotId);
        if (!row || row.status !== 'open' || Date.parse(row.starts_at) <= now || settings.provider !== 'crm') return null;
        const [entries, offered] = await Promise.all([
            WaitlistService.list(organizationId),
            createAdminClient().from('waitlist_offers').select('entry_id,status').eq('organization_id', organizationId).eq('slot_id', row.id),
        ]);
        if (offered.error) throw new Error('Não foi possível carregar as ofertas.');
        const alreadyOffered = new Set(((offered.data || []) as Array<{ entry_id: string; status: string }>).filter((item) => item.status !== 'failed').map((item) => item.entry_id));
        const start = slotStart(row);
        const fits = waitlistForTime(entries, { professionalId: row.professional_id, start, end: slotEnd(row) }, settings);
        const ref = slotRef(row.professional_id, start);
        // One look at the agenda per kind of person and service: free, inside the notice and with a room.
        const free = new Map<string, Promise<boolean>>();
        const isFree = (serviceId: string, newPatient: boolean) => {
            const key = `${serviceId}|${newPatient}`;
            if (!free.has(key)) {
                free.set(key, SchedulingService.search(organizationId, {
                    serviceId, professionalId: row.professional_id, limit: 200, includeRoomFull: true, newPatient,
                    place: sessionPlaceOf(row.modality, row.place),
                }, settings).then((found) => found.ok && found.slots.some((slot) => slot.ref === ref), () => false));
            }
            return free.get(key)!;
        };
        const candidates: OfferCandidate[] = [];
        for (const entry of fits) {
            let block: OfferBlock | null = null;
            if (!entry.notifyConsent) block = 'no_consent';
            else if (!waitlistAcceptsTime(entry, start, settings.timeZone)) block = 'preference';
            else if (alreadyOffered.has(entry.id)) block = 'already_offered';
            else {
                const serviceId = entry.serviceId ?? row.service_id;
                const newPatient = await SchedulingService.isNewPatient(organizationId, entry.leadId);
                if (!serviceId || !(await isFree(serviceId, newPatient))) block = 'unavailable';
            }
            candidates.push({ entryId: entry.id, leadName: entry.leadName, block, preference: entry.preference ?? '' });
        }
        return {
            slot: { id: row.id, professionalName: row.professional_name, serviceName: row.service_name, start, end: slotEnd(row), fits: fits.length },
            candidates,
        };
    }

    /** The Recepção offers the slot to up to three people. One failure never stops the others. */
    static async send(organizationId: string, userId: string, settings: SchedulingSettings, slotId: string, entryIds: string[], now = Date.now()): Promise<OfferSendResult> {
        if (settings.provider !== 'crm') return { ok: false, message: 'A oferta de vagas só funciona com a agenda do CRM.' };
        const ids = [...new Set(entryIds.filter((id) => UUID.test(id)))];
        if (!ids.length) return { ok: false, message: 'Escolha quem recebe a oferta.' };
        if (ids.length > WAITLIST_OFFER_MAX) return { ok: false, message: `Escolha no máximo ${WAITLIST_OFFER_MAX} pessoas por vez.` };
        const center = await AlertService.settings(organizationId);
        if (inQuietHours(center, now, settings.timeZone)) {
            return { ok: false, message: `Fora do horário de envio (silêncio das ${center.quietFrom} às ${center.quietTo}). Tente depois.` };
        }
        const view = await WaitlistOfferService.candidates(organizationId, settings, slotId, now).catch(() => null);
        if (!view) return { ok: false, message: 'Esta vaga não está mais aberta.' };
        const row = (await WaitlistOfferService.slot(organizationId, slotId))!;
        const supabase = createAdminClient();
        const start = view.slot.start;
        const template = settings.reminder.offerTemplateName;
        const results: Array<{ leadName: string; ok: boolean; message?: string }> = [];
        for (const entryId of ids) {
            const candidate = view.candidates.find((item) => item.entryId === entryId);
            if (!candidate) { results.push({ leadName: 'Paciente', ok: false, message: 'Não está mais na lista ou não cabe neste horário.' }); continue; }
            if (candidate.block) { results.push({ leadName: candidate.leadName, ok: false, message: OFFER_BLOCK_LABELS[candidate.block] }); continue; }
            const entry = (await WaitlistService.list(organizationId).catch(() => [])).find((item) => item.id === entryId);
            const conversationId = entry ? await LeadService.latestConversationId(organizationId, entry.leadId).catch(() => null) : null;
            if (!entry || !conversationId) { results.push({ leadName: candidate.leadName, ok: false, message: 'Sem conversa de WhatsApp com este paciente.' }); continue; }
            // A failed attempt is reused; any other earlier offer was refused above.
            const previous = await supabase.from('waitlist_offers').select('id').eq('organization_id', organizationId).eq('slot_id', row.id).eq('entry_id', entryId).eq('status', 'failed').maybeSingle();
            let offerId = (previous.data as { id: string } | null)?.id ?? null;
            if (offerId) {
                await supabase.from('waitlist_offers').update({ status: 'sent', detail: null, conversation_id: conversationId, created_by: userId, created_at: new Date(now).toISOString() })
                    .eq('id', offerId).eq('organization_id', organizationId);
            } else {
                const inserted = await supabase.from('waitlist_offers').insert({
                    organization_id: organizationId, slot_id: row.id, entry_id: entryId, lead_id: entry.leadId, conversation_id: conversationId, created_by: userId,
                }).select('id').single();
                offerId = (inserted.data as { id: string } | null)?.id ?? null;
                if (inserted.error || !offerId) { results.push({ leadName: candidate.leadName, ok: false, message: OFFER_BLOCK_LABELS.already_offered }); continue; }
            }
            const sent = await WhatsAppService.sendAutomated(organizationId, conversationId, {
                text: offerText(start, settings.timeZone, true), plainText: offerText(start, settings.timeZone, false), kind: 'waitlist_offer',
                button: { id: offerReplyId(offerId), title: OFFER_BUTTON_TITLE },
                template: template ? { name: template, language: settings.reminder.templateLanguage, values: offerTemplateValues(start, settings.timeZone), buttonPayload: offerReplyId(offerId) } : null,
            });
            if (!sent.ok) {
                await supabase.from('waitlist_offers').update({ status: 'failed', detail: sent.message.slice(0, 200) }).eq('id', offerId).eq('organization_id', organizationId);
                results.push({ leadName: candidate.leadName, ok: false, message: sent.message });
            } else results.push({ leadName: candidate.leadName, ok: true });
        }
        const sentCount = results.filter((item) => item.ok).length;
        await supabase.from('audit_logs').insert({
            user_name: userId, organization_id: organizationId, action: 'agenda.waitlist_offer', category: 'security',
            details: `slot ${slotId}: ${sentCount} de ${ids.length} ofertas enviadas`,
        });
        return { ok: true, results };
    }

    /**
     * A message of a person who may be answering an offer: the button, or a plain "sim" while nothing else was
     * sent to them after it. Books, or says the time was filled. True when the message was an answer.
     */
    static async handleReply(organizationId: string, conversation: { id: string; leadId: string }, text: string, replyId: string | null): Promise<boolean> {
        const supabase = createAdminClient();
        const buttonOffer = parseOfferReplyId(replyId);
        let offer: OfferRow | null = null;
        if (buttonOffer) {
            const { data } = await supabase.from('waitlist_offers').select(OFFER_COLUMNS)
                .eq('organization_id', organizationId).eq('lead_id', conversation.leadId).eq('id', buttonOffer).maybeSingle();
            offer = (data as OfferRow | null) ?? null;
        } else if (isOfferAcceptance(text)) {
            const { data } = await supabase.from('waitlist_offers').select(OFFER_COLUMNS)
                .eq('organization_id', organizationId).eq('lead_id', conversation.leadId).eq('status', 'sent')
                .gt('created_at', new Date(Date.now() - WORDS_VALID_MS).toISOString()).order('created_at', { ascending: false }).limit(1);
            const latest = ((data || []) as OfferRow[])[0] ?? null;
            if (latest) {
                // A "sim" to a question the assistant or the team asked after the offer is not this answer.
                const after = await supabase.from('omnichannel_messages').select('id').eq('organization_id', organizationId).eq('conversation_id', conversation.id)
                    .eq('direction', 'outbound').in('sender_type', ['agent', 'human']).gt('created_at', latest.created_at).limit(1);
                if (!after.error && !(after.data && after.data.length)) offer = latest;
            }
        }
        if (!offer) return false;
        // An answer to a message of the offer itself (a double tap) changes nothing and needs no reply.
        if (offer.status === 'accepted') return true;
        const say = (message: string) => WhatsAppService.sendNotice(organizationId, conversation.id, message).catch(() => undefined);
        const slot = await WaitlistOfferService.slot(organizationId, offer.slot_id);
        if (offer.status !== 'sent' || !slot || slot.status !== 'open' || Date.parse(slot.starts_at) <= Date.now()) {
            await say(OFFER_TEXTS.filled);
            return true;
        }
        const now = new Date().toISOString();
        const claim = await supabase.from('waitlist_offers').update({ status: 'accepted', answered_at: now })
            .eq('id', offer.id).eq('organization_id', organizationId).eq('status', 'sent').select('id');
        if (claim.error || !claim.data?.length) { await say(OFFER_TEXTS.filled); return true; }
        const { data: entry } = await supabase.from('waitlist_entries').select('service_id').eq('id', offer.entry_id).eq('organization_id', organizationId).maybeSingle();
        const serviceId = (entry as { service_id: string | null } | null)?.service_id ?? slot.service_id;
        const modality: AppointmentModality | null = isAppointmentModality(slot.modality) ? slot.modality : null;
        const place: AppointmentPlace | null = isAppointmentPlace(slot.place) ? slot.place : null;
        const result = serviceId
            ? await SchedulingService.book(organizationId, {
                serviceId, slotRef: slotRef(slot.professional_id, slotStart(slot)), leadId: conversation.leadId, conversationId: conversation.id,
                actor: { type: 'agent' }, modality, place,
            })
            : null;
        if (!result?.ok) {
            // Someone else took it first, or it is too close for this person: the offer is over for them.
            await supabase.from('waitlist_offers').update({ status: 'filled', detail: (result?.message ?? 'Serviço não definido').slice(0, 200) })
                .eq('id', offer.id).eq('organization_id', organizationId);
            await say(OFFER_TEXTS.unavailable);
            return true;
        }
        await AlertService.tryRaise(organizationId, 'waitlist_offer_accepted', { ref: offer.id, leadId: conversation.leadId, conversationId: conversation.id });
        await say(OFFER_TEXTS.booked(formatSlotTime(result.slot.start, result.timeZone)));
        return true;
    }
}
