import { describe, expect, it } from 'vitest';
import nextConfig from '../next.config';

type Rule = { source: string; headers: Array<{ key: string; value: string }> };
const header = (rule: Rule, key: string) => rule.headers.find((h) => h.key === key)?.value;

describe('security headers', async () => {
    const rules = (await nextConfig.headers!()) as Rule[];
    const pages = rules.find((rule) => rule.source === '/((?!chat/).*)')!;
    const chat = rules.find((rule) => rule.source === '/chat/:key*')!;

    it('S-1: every page forces https, forbids plug-ins and foreign bases and frames, and keeps forms on this site', () => {
        expect(header(pages, 'Strict-Transport-Security')).toBe('max-age=31536000');
        const csp = header(pages, 'Content-Security-Policy')!;
        for (const directive of ["object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'"]) expect(csp).toContain(directive);
        expect(header(pages, 'X-Frame-Options')).toBe('DENY');
    });

    it('S-1: the policy leaves script and style rules out (they would break the pages)', () => {
        for (const rule of [pages, chat]) expect(header(rule, 'Content-Security-Policy')).not.toMatch(/script-src|style-src|default-src/);
    });

    it('S-1: the site chat can still be embedded in the clinic site, and gets the other protections', () => {
        const csp = header(chat, 'Content-Security-Policy')!;
        expect(csp).toContain('frame-ancestors *');
        expect(csp).toContain("object-src 'none'");
        expect(header(chat, 'Strict-Transport-Security')).toBe('max-age=31536000');
        expect(header(chat, 'X-Frame-Options')).toBeUndefined();
    });

    it('HSTS does not reach other subdomains and is not preloaded', () => {
        expect(header(pages, 'Strict-Transport-Security')).not.toMatch(/includeSubDomains|preload/);
    });
});
