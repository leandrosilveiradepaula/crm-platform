/**
 * AI help for the reception team inside a conversation: a short summary of
 * what the person wants, a suggested reply and "Arrumar meu texto". Pure
 * helpers only (prompts, transcript, safety checks); the service calls the
 * organization's model.
 *
 * Safety rules that every helper here follows:
 * - Only the WhatsApp conversation goes to the model: contact, assistant and
 *   team messages. Internal notes, the clinical session notes of the
 *   professionals and any other record never do.
 * - Nothing is sent to the person by the AI: the reception reads, edits and
 *   presses Enviar.
 * - Signs of crisis (risk to life, self-harm) turn the summary into a warning
 *   and switch the suggestion off: the protocol of the clinic comes first.
 */

export const RECEPTION_AI_LIMITS = { messages: 40, messageChars: 1500, transcriptChars: 12_000, textChars: 2000, summaryChars: 600, replyChars: 1200 } as const;

export interface TranscriptMessage {
    senderType: string;
    content: string;
}

const clean = (value: string, max: number) => value.replace(/\u0000/g, '').replace(/\s+/g, ' ').trim().slice(0, max);

/**
 * The conversation as the model reads it: the last messages, oldest first,
 * each labelled with who wrote it. Internal notes and system lines are left
 * out (they may hold things the team wrote only for itself).
 */
export function receptionTranscript(messages: readonly TranscriptMessage[]): string {
    const labels: Record<string, string> = { contact: 'Pessoa', agent: 'IA da clínica', human: 'Recepção' };
    const lines = messages
        .filter((message) => message.senderType in labels && message.content.trim())
        .slice(-RECEPTION_AI_LIMITS.messages)
        .map((message) => `${labels[message.senderType]}: ${clean(message.content, RECEPTION_AI_LIMITS.messageChars)}`);
    let text = lines.join('\n');
    // Keep the end of the conversation when it is long: the latest messages matter most.
    if (text.length > RECEPTION_AI_LIMITS.transcriptChars) text = text.slice(text.length - RECEPTION_AI_LIMITS.transcriptChars);
    return text;
}

const fold = (value: string) => value.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

/** Words that point to risk to life or self-harm, in everyday Portuguese. */
const CRISIS_PATTERNS: readonly RegExp[] = [
    /\bsuicid/, /\bme matar\b/, /\bmatar a mim\b/, /\bme mato\b/, /\btirar (a )?minha (propria )?vida\b/, /\bacabar com (a )?minha vida\b/,
    /\bnao (quero|aguento) mais viver\b/, /\bquero morrer\b/, /\bvontade de morrer\b/, /\bme cortar\b/, /\bme corto\b/, /\bautoles/,
    /\bme machucar\b/, /\bsem saida\b.*\bmorrer\b/, /\boverdose\b/,
];

/** True when the contact's messages show signs of crisis. */
export function hasCrisisSigns(messages: readonly TranscriptMessage[]): boolean {
    return messages.some((message) => message.senderType === 'contact' && CRISIS_PATTERNS.some((pattern) => pattern.test(fold(message.content))));
}

export const CRISIS_WARNING = 'ATENÇÃO: a pessoa pode estar em risco. Siga o protocolo da clínica agora: chame a responsável, ofereça o CVV (188, 24 horas) e, em emergência, o SAMU (192). Não use respostas prontas nem sugestões da IA nesta conversa.';

const COMMON_RULES = [
    'Você ajuda a recepção de uma clínica. Escreva em português do Brasil, com palavras simples e frases curtas.',
    'Use só o que está na conversa e nas informações da clínica dadas aqui. Nunca invente horário, preço, profissional, convênio ou regra.',
    'Não dê orientação clínica, diagnóstico ou opinião sobre o caso. Não repita detalhes íntimos ou de saúde além do necessário para a recepção agir.',
].join('\n');

/** Summary: what the person wants and what is missing, in at most four short lines. */
export const SUMMARY_INSTRUCTIONS = [
    COMMON_RULES,
    'Resuma a conversa para a secretária que vai atender agora. No máximo 4 linhas curtas, neste formato:',
    'Quer: (o pedido, em poucas palavras)',
    'Já sabemos: (serviço, particular ou plano, unidade, dias e horários preferidos, só o que a pessoa disse)',
    'Falta: (o que a recepção precisa fazer ou perguntar agora)',
    'Atenção: (só se houver algo urgente ou delicado; senão, não escreva esta linha)',
    'Não escreva nada além dessas linhas.',
].join('\n');

/** Suggested reply: one message the reception can send after reading it. */
export function suggestionInstructions(clinicFacts: string): string {
    return [
        COMMON_RULES,
        'Escreva UMA resposta curta e educada que a secretária possa mandar agora para a pessoa, continuando a conversa.',
        'Se a pessoa perguntou algo que não está nas informações da clínica, diga que vai confirmar e voltar em seguida.',
        'Para horários, não ofereça horários específicos: diga que vai ver os horários livres (a secretária usa o botão Agendar).',
        'Responda só com o texto da mensagem, sem aspas e sem explicações.',
        clinicFacts ? `Informações da clínica (use só se ajudarem):\n${clinicFacts}` : '',
    ].filter(Boolean).join('\n');
}

/** "Arrumar meu texto": same meaning, correct Portuguese, polite. */
export const POLISH_INSTRUCTIONS = [
    'Você revisa mensagens que a recepção de uma clínica vai mandar pelo WhatsApp.',
    'Corrija ortografia, acentos e pontuação e deixe a mensagem educada e clara, com palavras simples.',
    'Mantenha exatamente o mesmo sentido. Não mude datas, horários, valores, nomes, endereços nem números. Não acrescente informações nem promessas.',
    'Mantenha o tamanho parecido. Responda só com a mensagem revisada, sem aspas e sem explicações.',
].join('\n');

/** Clinic facts for the suggestion, from the quick replies (Configurações → Assistente). */
export function clinicFactsFrom(replies: ReadonlyArray<{ title: string; text: string }>, max = 3000): string {
    return replies.map((reply) => `- ${clean(reply.title, 120)}: ${clean(reply.text, 400)}`).join('\n').slice(0, max);
}

/** Model output trimmed and without wrapping quotes. */
export function cleanModelText(value: string, max: number): string {
    return value.replace(/\u0000/g, '').trim().replace(/^["“”']+|["“”']+$/g, '').trim().slice(0, max);
}

/**
 * Facts that changed between the reception's text and the polished one:
 * numbers (dates, times, values, phones) and capitalized names. The screen
 * warns about them so a change of meaning never goes out unnoticed.
 */
export function changedFacts(before: string, after: string): string[] {
    const numbers = (value: string) => (value.match(/\d+(?:[.,:/h]\d+)*/g) || []).map((item) => item.replace(/h/g, ':'));
    const names = (value: string) => (value.match(/(?<![.!?]\s|^)\b[A-ZÀ-Ý][a-zà-ÿ]{2,}\b/g) || []);
    const missing = (from: string[], to: string[]) => from.filter((item) => !to.includes(item));
    const result = new Set<string>([
        ...missing(numbers(before), numbers(after)),
        ...missing(numbers(after), numbers(before)),
        ...missing(names(before), names(after)),
        ...missing(names(after), names(before)),
    ]);
    return [...result].slice(0, 6);
}
