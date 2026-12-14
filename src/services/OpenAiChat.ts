/**
 * Minimal OpenAI Chat Completions client over fetch (no extra dependency).
 * Only what the virtual assistant needs: one request, function tools and
 * errors that keep the HTTP status and OpenAI error code, never the key.
 */

export const OPENAI_CHAT_URL = 'https://api.openai.com/v1/chat/completions';

export type OpenAiToolCall = { id: string; type: 'function'; function: { name: string; arguments: string } };
export type OpenAiContentPart =
    | { type: 'text'; text: string }
    | { type: 'image_url'; image_url: { url: string; detail?: 'low' | 'high' | 'auto' } };
export type OpenAiMessage =
    | { role: 'system'; content: string }
    | { role: 'user'; content: string | OpenAiContentPart[] }
    | { role: 'assistant'; content: string | null; tool_calls?: OpenAiToolCall[] }
    | { role: 'tool'; tool_call_id: string; content: string };
export type OpenAiTool = { type: 'function'; function: { name: string; description?: string; parameters: unknown } };

export interface OpenAiChatRequest {
    model: string;
    messages: OpenAiMessage[];
    max_completion_tokens: number;
    reasoning_effort?: 'low' | 'medium' | 'high';
    tools?: OpenAiTool[];
    tool_choice?: 'auto' | 'none';
}

export interface OpenAiChatResponse {
    choices: { finish_reason: string | null; message: { content: string | null; refusal?: string | null; tool_calls?: OpenAiToolCall[] } }[];
    usage?: { prompt_tokens?: number; completion_tokens?: number };
}

export class OpenAiError extends Error {
    constructor(public readonly status: number | null, public readonly code: string | null) {
        super(`OPENAI_${status ?? 'NETWORK'}`);
    }
}

/** Tool definitions in the Anthropic shape (name, description, input_schema) as OpenAI function tools. */
export function toOpenAiTools(definitions: { name: string; description?: string; input_schema: unknown }[]): OpenAiTool[] {
    return definitions.map((tool) => ({
        type: 'function',
        function: { name: tool.name, ...(tool.description ? { description: tool.description } : {}), parameters: tool.input_schema },
    }));
}

export async function openAiChat(apiKey: string, body: OpenAiChatRequest, timeoutMs: number): Promise<OpenAiChatResponse> {
    let response: Response;
    try {
        response = await fetch(OPENAI_CHAT_URL, {
            method: 'POST',
            headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
            body: JSON.stringify(body),
            signal: AbortSignal.timeout(timeoutMs),
            cache: 'no-store',
        });
    } catch {
        throw new OpenAiError(null, null);
    }
    if (!response.ok) {
        let code: string | null = null;
        try {
            const payload = await response.json() as { error?: { code?: unknown; type?: unknown } };
            const raw = payload?.error?.code ?? payload?.error?.type;
            code = typeof raw === 'string' ? raw : null;
        } catch { /* body is not JSON */ }
        throw new OpenAiError(response.status, code);
    }
    const data = await response.json() as OpenAiChatResponse;
    if (!data || !Array.isArray(data.choices) || !data.choices[0]?.message) throw new OpenAiError(502, 'invalid_response');
    return data;
}
