import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
    BILLING_NAVIGATION, CARE_SEARCH_EXTRAS, CONSULTA_NAVIGATION, RECEPTION_NAVIGATION, WORKSPACE_NAVIGATION, careNavigationFor, isReceptionRole, resolveWorkspace, sanitizeWorkspaceSettings, usesReceptionMenu,
} from '../src/config/workspace';
import { RECEPTION_INBOX_TABS, matchesReceptionTab, type InboxConversation } from '../src/config/service-inbox';
import {
    CRISIS_WARNING, changedFacts, cleanModelText, clinicFactsFrom, hasCrisisSigns, receptionTranscript, suggestionInstructions, SUMMARY_INSTRUCTIONS, POLISH_INSTRUCTIONS,
} from '../src/config/reception-ai';

const source = (path: string) => readFileSync(resolve(process.cwd(), path), 'utf8');
const hrefs = (navigation: { sections: readonly { items: readonly { href: string }[] }[] }) => navigation.sections.flatMap((section) => section.items.map((item) => item.href));

describe('Reception menu (T1)', () => {
    it('gives the front desk Hoje, Conversas, Agenda, Tarefas and the team chat', () => {
        expect(hrefs(RECEPTION_NAVIGATION)).toEqual(['/hoje', '/atendimento', '/agenda', '/activities', '/atendimento/equipe']);
        expect(RECEPTION_NAVIGATION.tabs.map((item) => item.href)).toEqual(['/hoje', '/atendimento', '/agenda', '/activities']);
    });

    it('keeps the full menu for administrators and managers, and when the organization turns it off', () => {
        expect(careNavigationFor('vendedor', true)).toBe(RECEPTION_NAVIGATION);
        expect(careNavigationFor('support', true)).toBe(CONSULTA_NAVIGATION);
        expect(careNavigationFor('admin', true)).toBe(WORKSPACE_NAVIGATION.care);
        // Same menu, shorter: the manager does not get what only an administrator can open.
        const manager = hrefs(careNavigationFor('manager', true));
        expect(manager).toContain('/financeiro');
        expect(manager).not.toContain('/financeiro/comprovantes');
        expect(manager).not.toContain('/assistente');
        expect(careNavigationFor('vendedor', false)).not.toBe(RECEPTION_NAVIGATION);
        expect(hrefs(careNavigationFor('vendedor', false))).not.toContain('/financeiro');
        expect(careNavigationFor(null, true)).toBe(WORKSPACE_NAVIGATION.care);
        expect(isReceptionRole('admin')).toBe(false);
        expect(usesReceptionMenu('vendedor', true)).toBe(true);
    });

    it('limits the financial profile navigation to the review queue', () => {
        expect(careNavigationFor('finance', true)).toBe(BILLING_NAVIGATION);
        expect(hrefs(BILLING_NAVIGATION)).toEqual(['/financeiro', '/financeiro/revisao', '/financeiro/saldos', '/financeiro/inadimplencia', '/financeiro/recebimentos', '/financeiro/conciliacao', '/financeiro/comprovantes', '/financeiro/convenios', '/financeiro/pacotes', '/financeiro/repasses', '/financeiro/despesas', '/financeiro/resultado', '/financeiro/dmed']);
    });

    it('removes no screen: every reception item is also in the full menu, and search lists the full menu', () => {
        const full = hrefs(WORKSPACE_NAVIGATION.care);
        for (const href of hrefs(RECEPTION_NAVIGATION)) expect(full).toContain(href);
        const searchable = [...full, ...CARE_SEARCH_EXTRAS.map((item) => item.href)];
        expect(searchable).toEqual(expect.arrayContaining(['/leads', '/leads/indicadores', '/atendimento/estatisticas', '/assistente', '/fluxos', '/minha-agenda', '/settings']));
        expect(source('src/components/layout/CareCommandBar.tsx')).toContain('WORKSPACE_NAVIGATION.care.sections');
        expect(source('src/components/layout/CareCommandBar.tsx')).toContain('CARE_SEARCH_EXTRAS');
    });

    it('stores the switch, defaults it on and keeps it when the appearance is saved without it', () => {
        expect(sanitizeWorkspaceSettings({ receptionMenu: false })).toEqual({ receptionMenu: false });
        expect(sanitizeWorkspaceSettings({ receptionMenu: 'no' })).toEqual({});
        expect(resolveWorkspace(null).receptionMenu).toBe(true);
        expect(resolveWorkspace({ receptionMenu: false }).receptionMenu).toBe(false);
        expect(source('src/services/SettingsService.ts')).toContain('...(await SettingsService.getWorkspaceSettings(organizationId)), ...sanitizeWorkspaceSettings(settings)');
    });

    it('is display only: the inbox and agenda actions still check permissions on the server', () => {
        for (const path of ['src/app/(dashboard)/atendimento/actions.ts', 'src/app/(dashboard)/agenda/actions.ts', 'src/app/(dashboard)/atendimento/scheduling-actions.ts']) {
            expect(source(path)).toContain("requirePermission('leads:edit')");
        }
        expect(source('src/config/workspace.ts')).toContain('Hiding an item is not access control');
    });
});

describe('Conversations for the reception (T3)', () => {
    const conversation = (changes: Partial<InboxConversation>): InboxConversation => ({
        id: 'c', channel: 'whatsapp', status: 'active', handledBy: 'agent', queue: null, assignedTo: null, assignedName: null, contactName: 'Ana',
        contactPhone: null, unreadCount: 0, lastMessageAt: null, lastMessage: null, lead: null, lastInboundAt: null, isSimulated: false, waitingSince: null, ...changes,
    });

    it('splits open conversations in three tabs', () => {
        expect(RECEPTION_INBOX_TABS).toEqual(['waiting', 'agent', 'all']);
        expect(matchesReceptionTab(conversation({ handledBy: 'human' }), 'waiting', 'me')).toBe(true);
        expect(matchesReceptionTab(conversation({ handledBy: 'human', assignedTo: 'me' }), 'waiting', 'me')).toBe(true);
        expect(matchesReceptionTab(conversation({ handledBy: 'human', assignedTo: 'other' }), 'waiting', 'me')).toBe(false);
        expect(matchesReceptionTab(conversation({ handledBy: 'agent' }), 'agent', 'me')).toBe(true);
        expect(matchesReceptionTab(conversation({ status: 'closed', handledBy: 'human' }), 'all', 'me')).toBe(false);
    });

    it('names every button, keeps the full filters one tap away and hides the simulator from the reception', () => {
        const inbox = source('src/components/inbox/ServiceInbox.tsx');
        expect(inbox).toContain('data-qa-region="reception-inbox-tabs"');
        expect(inbox).toContain('Mais filtros (encerradas, filas, não lidas)');
        expect(inbox).toContain('data-qa-region="reception-conversation-actions"');
        expect(inbox).toContain('conversation.isSimulated && !simple');
        expect(inbox).toContain('useReceptionMode()');
    });
});

describe('Agendar em 1 toque (T4)', () => {
    it('opens on what the triage chose and shows the next free times by itself', () => {
        const actions = source('src/app/(dashboard)/atendimento/scheduling-actions.ts');
        expect(actions).toContain('suggestion: await triageSuggestion(');
        const sheet = source('src/components/inbox/SchedulingSheet.tsx');
        expect(sheet).toContain('triage?.professionalIds.length === 1');
        expect(sheet).toContain('Próximos horários livres');
        expect(sheet).toContain('Ver mais horários');
        // Booking still asks the agenda again, so a slot taken meanwhile is refused.
        expect(sheet).toContain('bookSlot(target');
    });
});

describe('AI help for the reception (A2, A3, A4) follows the safety rules', () => {
    const messages = [
        { senderType: 'contact', content: 'Oi, quero marcar para meu filho de 9 anos' },
        { senderType: 'agent', content: 'Claro! Particular ou plano?' },
        { senderType: 'note', content: 'nota só da equipe' },
        { senderType: 'system', content: 'O assistente passou a conversa para a equipe.' },
        { senderType: 'human', content: 'Vou ver os horários' },
    ];

    it('sends only the conversation: no internal notes, no system lines, no clinical notes', () => {
        const transcript = receptionTranscript(messages);
        expect(transcript).toContain('Pessoa: Oi, quero marcar');
        expect(transcript).toContain('IA da clínica: Claro!');
        expect(transcript).toContain('Recepção: Vou ver');
        expect(transcript).not.toContain('nota só da equipe');
        expect(transcript).not.toContain('passou a conversa');
        const service = source('src/services/ReceptionAiService.ts');
        expect(service).not.toMatch(/session_notes|SessionNote/);
        // Nothing is sent by the AI.
        expect(service).not.toMatch(/deliver|storeOutbound|sendText|sendTemplate/);
    });

    it('puts crisis first: a warning in the summary and no suggestion', () => {
        expect(hasCrisisSigns([{ senderType: 'contact', content: 'Não aguento mais viver, quero morrer' }])).toBe(true);
        expect(hasCrisisSigns([{ senderType: 'contact', content: 'Penso em suicídio' }])).toBe(true);
        expect(hasCrisisSigns([{ senderType: 'agent', content: 'Em caso de suicídio ligue 188' }])).toBe(false);
        expect(hasCrisisSigns(messages)).toBe(false);
        expect(CRISIS_WARNING).toContain('188');
        expect(CRISIS_WARNING).toContain('192');
        const service = source('src/services/ReceptionAiService.ts');
        expect(service).toContain('if (hasCrisisSigns(messages)) return { ok: false, message: CRISIS_WARNING }');
    });

    it('tells the model never to invent times, prices or rules, nor to give clinical advice', () => {
        for (const prompt of [SUMMARY_INSTRUCTIONS, suggestionInstructions('')]) {
            expect(prompt).toContain('Nunca invente horário, preço, profissional, convênio ou regra');
            expect(prompt).toContain('Não dê orientação clínica');
        }
        expect(suggestionInstructions('')).toContain('não ofereça horários específicos');
        expect(POLISH_INSTRUCTIONS).toContain('Não mude datas, horários, valores, nomes');
    });

    it('warns when the polished text changed a date, time, value or name', () => {
        expect(changedFacts('Sua consulta é amanhã às 14h com a Dra. Ana', 'Sua consulta é amanhã às 15h com a Dra. Ana')).toEqual(expect.arrayContaining(['14', '15']));
        expect(changedFacts('ola tudo bem, sua consulta e as 14:00', 'Olá, tudo bem? Sua consulta é às 14:00.')).toEqual([]);
        expect(changedFacts('valor de 150 reais', 'valor de 180 reais')).toEqual(expect.arrayContaining(['150', '180']));
    });

    it('cleans the model text and builds clinic facts from the quick replies', () => {
        expect(cleanModelText('"Olá!"', 100)).toBe('Olá!');
        expect(clinicFactsFrom([{ title: 'Convênios', text: 'Unimed e Bradesco' }])).toBe('- Convênios: Unimed e Bradesco');
    });

    it('requires the inbox permission and never sends: the reception presses Enviar', () => {
        const actions = source('src/app/(dashboard)/atendimento/actions.ts');
        for (const name of ['summarizeInboxConversation', 'suggestInboxReply', 'polishInboxText']) expect(actions).toContain(`export async function ${name}(`);
        const inbox = source('src/components/inbox/ServiceInbox.tsx');
        expect(inbox).toContain('Sugestão da IA: leia, corrija o que precisar e só depois aperte Enviar.');
        expect(inbox).toContain('Usar o texto arrumado');
        expect(inbox).toContain('Manter o meu');
    });
});
