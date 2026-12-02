/**
 * Ready answers ("respostas prontas") for the team in the service inbox.
 * They come from the same configuration the AI assistant answers with
 * (Configurações → Assistente): the questions and answers, the units, the
 * accepted insurance, the services and the team hours. One source, so the
 * team and the assistant say the same thing. Pure helpers.
 */
import type { ServiceAgentSettings } from './service-agent';

export interface QuickReply {
    id: string;
    title: string;
    text: string;
    /** Where it comes from, shown in the list. */
    group: 'Pergunta frequente' | 'Unidade' | 'Convênios' | 'Serviços' | 'Horário';
}

const joinList = (items: string[]): string =>
    items.length <= 1 ? items.join('') : `${items.slice(0, -1).join(', ')} e ${items[items.length - 1]}`;

export function quickRepliesFrom(settings: Pick<ServiceAgentSettings, 'faq' | 'units' | 'insurance' | 'services' | 'teamHours'>): QuickReply[] {
    const replies: QuickReply[] = [];
    settings.faq.forEach((item, index) => {
        if (item.question.trim() && item.answer.trim()) {
            replies.push({ id: `faq-${index}`, title: item.question.trim(), text: item.answer.trim(), group: 'Pergunta frequente' });
        }
    });
    settings.units.forEach((unit, index) => {
        const parts = [unit.address.trim(), unit.hours.trim()].filter(Boolean);
        if (!unit.name.trim() || !parts.length) return;
        replies.push({ id: `unit-${index}`, title: `Endereço: ${unit.name.trim()}`, text: `${unit.name.trim()}: ${parts.join('. ')}.`, group: 'Unidade' });
    });
    const insurance = settings.insurance.map((item) => item.trim()).filter(Boolean);
    if (insurance.length) {
        replies.push({ id: 'insurance', title: 'Convênios aceitos', text: `Atendemos ${joinList(insurance)}.`, group: 'Convênios' });
    }
    const services = settings.services.filter((service) => service.name.trim());
    if (services.length) {
        const lines = services.map((service) => `• ${service.name.trim()}${service.details.trim() ? `: ${service.details.trim()}` : ''}`);
        replies.push({ id: 'services', title: 'Serviços e valores', text: ['Nossos serviços:', ...lines].join('\n'), group: 'Serviços' });
    }
    if (settings.teamHours.trim()) {
        replies.push({ id: 'hours', title: 'Horário de atendimento', text: `Nosso horário de atendimento: ${settings.teamHours.trim()}.`, group: 'Horário' });
    }
    return replies;
}

/** Case- and accent-insensitive search on title and text. */
export function filterQuickReplies(replies: QuickReply[], query: string): QuickReply[] {
    const fold = (value: string) => value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
    const words = fold(query).split(/\s+/).filter(Boolean);
    if (!words.length) return replies;
    return replies.filter((reply) => {
        const haystack = fold(`${reply.title} ${reply.text} ${reply.group}`);
        return words.every((word) => haystack.includes(word));
    });
}

/** Puts the chosen answer in the composer: alone when empty, else on a new paragraph. */
export function insertQuickReply(current: string, text: string): string {
    const trimmed = current.replace(/\s+$/, '');
    return trimmed ? `${trimmed}\n\n${text}` : text;
}
