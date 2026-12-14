import { serviceFacts, type SchedulingSettings } from './scheduling';
import type { ServiceAgentSettings } from './service-agent';

/**
 * Services and units are kept in one place, Configurações → Agenda. The
 * assistant, Fluxos and Respostas prontas read them through this merge; what
 * was saved in the assistant before (service_agent) still counts when the
 * agenda has nothing with the same name.
 */
const key = (value: string) => value.normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();

export function withAgendaKnowledge<T extends Pick<ServiceAgentSettings, 'services' | 'units' | 'insurance'>>(
    agent: T,
    scheduling: Pick<SchedulingSettings, 'services' | 'units'> & Partial<Pick<SchedulingSettings, 'healthPlans'>> | null | undefined,
): T {
    if (!scheduling) return agent;
    const plans = scheduling.healthPlans ?? [];
    const services = scheduling.services.map((service) => ({
        name: service.name,
        details: [service.details, service.format === 'group' || typeof service.price === 'number' || service.requiresServiceId || service.planPrices?.length ? serviceFacts(service, scheduling.services, plans) : '']
            .filter(Boolean).join(' · '),
    }));
    // Health plans are kept in Configurações → Agenda → Planos de saúde; older names saved only in the assistant still count.
    const planNames = new Set(plans.map((plan) => key(plan.name)));
    const insurance = [...plans.map((plan) => plan.name), ...(agent.insurance ?? []).filter((name) => !planNames.has(key(name)))];
    const serviceNames = new Set(services.map((service) => key(service.name)));
    const units = (scheduling.units ?? []).filter((unit) => !unit.restricted).map((unit) => ({
        name: unit.name, address: unit.address, modality: unit.modality, hours: unit.hours,
    }));
    const unitNames = new Set((scheduling.units ?? []).map((unit) => key(unit.name)));
    return {
        ...agent,
        services: [...services, ...agent.services.filter((service) => !serviceNames.has(key(service.name)))],
        units: [...units, ...agent.units.filter((unit) => !unitNames.has(key(unit.name)))],
        insurance,
    };
}

/**
 * What an older assistant configuration had and the agenda does not: shown
 * once in the agenda editor so nothing is lost when it is saved there.
 */
export function legacyAgentKnowledge(
    agent: Pick<ServiceAgentSettings, 'services' | 'units'> & Partial<Pick<ServiceAgentSettings, 'insurance'>> | null | undefined,
    scheduling: Pick<SchedulingSettings, 'services' | 'units'> & Partial<Pick<SchedulingSettings, 'healthPlans'>>,
) {
    if (!agent) return { services: [], units: [], insurance: [] };
    const serviceNames = new Set(scheduling.services.map((service) => key(service.name)));
    const unitNames = new Set(scheduling.units.map((unit) => key(unit.name)));
    const planNames = new Set((scheduling.healthPlans ?? []).map((plan) => key(plan.name)));
    return {
        services: agent.services.filter((service) => !serviceNames.has(key(service.name))),
        units: agent.units.filter((unit) => !unitNames.has(key(unit.name))),
        insurance: (agent.insurance ?? []).filter((name) => !planNames.has(key(name))),
    };
}

/** Something the assistant needs to answer well and is still empty in Configurações → Agenda. */
export interface ClinicKnowledgeGap { area: 'services' | 'units' | 'professionals'; text: string }

const listNames = (names: string[]) => names.length > 3 ? `${names.slice(0, 3).join(', ')} e mais ${names.length - 3}` : names.join(', ');

/**
 * What is missing for the assistant to explain the clinic: services without
 * a description, units without address or hours, and professionals taking
 * new patients without any service (never offered).
 */
export function clinicKnowledgeGaps(scheduling: Pick<SchedulingSettings, 'services' | 'units' | 'professionals'>): ClinicKnowledgeGap[] {
    const gaps: ClinicKnowledgeGap[] = [];
    const noDetails = scheduling.services.filter((service) => !service.details?.trim()).map((service) => service.name);
    if (noDetails.length) {
        gaps.push({ area: 'services', text: `${noDetails.length === 1 ? '1 serviço sem descrição' : `${noDetails.length} serviços sem descrição`} (${listNames(noDetails)}). Sem ela, o assistente não sabe explicar o que é nem o valor.` });
    }
    const inPerson = (scheduling.units ?? []).filter((unit) => unit.modality !== 'online');
    const noAddress = inPerson.filter((unit) => !unit.address.trim()).map((unit) => unit.name);
    if (noAddress.length) {
        gaps.push({ area: 'units', text: `${noAddress.length === 1 ? '1 unidade sem endereço' : `${noAddress.length} unidades sem endereço`} (${listNames(noAddress)}).` });
    }
    const noHours = (scheduling.units ?? []).filter((unit) => !unit.hours.trim()).map((unit) => unit.name);
    if (noHours.length) {
        gaps.push({ area: 'units', text: `${noHours.length === 1 ? '1 unidade sem horário' : `${noHours.length} unidades sem horário`} (${listNames(noHours)}).` });
    }
    const noService = scheduling.professionals.filter((item) => item.acceptsNewPatients !== false && item.serviceIds.length === 0).map((item) => item.name);
    if (noService.length) {
        gaps.push({ area: 'professionals', text: `${noService.length === 1 ? '1 profissional sem nenhum serviço' : `${noService.length} profissionais sem nenhum serviço`} (${listNames(noService)}): nunca ${noService.length === 1 ? 'é oferecido' : 'são oferecidos'} aos pacientes.` });
    }
    return gaps;
}
