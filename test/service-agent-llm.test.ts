import { afterEach, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { isSecretBoxReady, openSecret, sealSecret } from '../src/lib/secret-box';
import { SERVICE_AGENT_LLM_DEFAULT, SERVICE_AGENT_LLM_MODELS, apiKeyHint, isServiceAgentLlmModel, looksLikeAnthropicKey } from '../src/config/service-agent-llm';

const read = (f: string) => readFileSync(f, 'utf8');
const previous = process.env.CRM_SECRETS_KEY;
afterEach(() => { if (previous === undefined) delete process.env.CRM_SECRETS_KEY; else process.env.CRM_SECRETS_KEY = previous; });

describe('secret box', () => {
    it('refuses to store secrets without a 32-byte server key', () => {
        delete process.env.CRM_SECRETS_KEY;
        expect(isSecretBoxReady()).toBe(false);
        expect(() => sealSecret('x')).toThrow('SECRET_BOX_NOT_CONFIGURED');
        process.env.CRM_SECRETS_KEY = Buffer.from('short').toString('base64');
        expect(isSecretBoxReady()).toBe(false);
    });

    it('round-trips, never stores the plain value and detects tampering or another key', () => {
        process.env.CRM_SECRETS_KEY = randomBytes(32).toString('base64');
        const key = 'sk-ant-api03-exampleexampleexample';
        const sealed = sealSecret(key);
        expect(sealed).not.toContain(key);
        expect(sealed).not.toBe(sealSecret(key));
        expect(openSecret(sealed)).toBe(key);
        const parts = sealed.split(':');
        const tampered = [parts[0], parts[1], parts[2], Buffer.from('other-ciphertext').toString('base64')].join(':');
        expect(() => openSecret(tampered)).toThrow();
        process.env.CRM_SECRETS_KEY = randomBytes(32).toString('base64');
        expect(() => openSecret(sealed)).toThrow();
    });
});

describe('AI connection settings', () => {
    it('offers current Claude models with the most capable as default', () => {
        expect(SERVICE_AGENT_LLM_DEFAULT.model).toBe('claude-opus-5-5');
        expect(SERVICE_AGENT_LLM_MODELS.anthropic.map((m) => m.id)).toEqual(['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-haiku-5-5']);
        expect(isServiceAgentLlmModel('anthropic', 'gpt-4')).toBe(false);
        expect(looksLikeAnthropicKey('sk-ant-api03-abcdefghijklmnopqrstuv')).toBe(true);
        expect(looksLikeAnthropicKey('sk-ant- with spaces')).toBe(false);
        expect(looksLikeAnthropicKey('AIzaSy-something')).toBe(false);
        expect(apiKeyHint('sk-ant-api03-abcd1234')).toBe('1234');
    });

    it('never sends the key back and manages it only through audited admin actions', () => {
        const service = read('src/services/ServiceAgentLlmService.ts');
        const actions = read('src/app/(dashboard)/settings/actions.ts');
        expect(service).toContain('patch.api_key_ciphertext = sealSecret(input.apiKey);');
        expect(service).not.toMatch(/apiKey:\s*row|api_key_ciphertext:\s*row/);
        const view = service.split('static async getView')[1].split('static async save')[0];
        expect(view).not.toContain('openSecret');
        expect(view).toContain('hasKey: Boolean(row?.api_key_ciphertext)');
        for (const fn of ['saveServiceAgentLlm', 'removeServiceAgentLlmKey', 'testServiceAgentLlm']) {
            expect(actions).toMatch(new RegExp(`${fn}\\([^)]*\\)[^{]*\\{\\n\\s+const \\{[^}]*\\} = await requireAuditedAdminAction\\('service_agent\\.llm\\.manage'\\)`));
        }
        expect(read('src/lib/admin-audit.ts')).toContain("'service_agent.llm.manage': 'settings:manage_organization'");
        expect(read('.env.example')).toMatch(/^CRM_SECRETS_KEY=$/m);
    });

    it('keeps the credentials table server-only', () => {
        const sql = read('supabase/migrations/20261129000300_platform_service_agent_llm.sql');
        expect(sql).toContain('ENABLE ROW LEVEL SECURITY');
        expect(sql).toContain('REVOKE ALL ON TABLE public.service_agent_llm FROM anon;');
        expect(sql).toContain('REVOKE ALL ON TABLE public.service_agent_llm FROM authenticated;');
        expect(sql).not.toMatch(/api_key\s+text|DROP|DELETE FROM/);
    });

    it('tests the connection with one small real request and readable errors', () => {
        const service = read('src/services/ServiceAgentLlmService.ts');
        expect(service).toContain("new Anthropic({ apiKey, maxRetries: 0, timeout: 30_000 })");
        expect(service).toContain('error instanceof Anthropic.AuthenticationError');
        expect(service).toContain('error instanceof Anthropic.NotFoundError');
    });
});
