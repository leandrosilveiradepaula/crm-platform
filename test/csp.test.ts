import { describe, expect, it, vi } from 'vitest';
import { NextRequest } from 'next/server';
import { buildCsp, isEmbeddablePath, newNonce } from '../src/config/csp';

vi.mock('iron-session', () => ({ getIronSession: async () => ({ isLoggedIn: false }) }));

import { middleware } from '../src/middleware';

describe('script policy with a nonce', () => {
    it('allows only this site and the nonced scripts, keeps the other protections, and says nothing about styles', () => {
        const csp = buildCsp({ nonce: 'abc123==' });
        expect(csp).toContain("script-src 'self' 'nonce-abc123==' 'strict-dynamic'");
        for (const directive of ["object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'"]) expect(csp).toContain(directive);
        expect(csp).not.toMatch(/unsafe-inline|unsafe-eval|default-src|style-src/);
    });

    it('eval is allowed only for the development server', () => {
        expect(buildCsp({ nonce: 'n', development: true })).toContain("'unsafe-eval'");
        expect(buildCsp({ nonce: 'n' })).not.toContain('unsafe-eval');
    });

    it('the emergency switch drops only the script rule', () => {
        const csp = buildCsp({ nonce: 'n', scriptRule: false });
        expect(csp).not.toContain('script-src');
        for (const directive of ["object-src 'none'", "base-uri 'self'", "form-action 'self'", "frame-ancestors 'none'"]) expect(csp).toContain(directive);
    });

    it('only the site chat page may be framed', () => {
        expect(buildCsp({ nonce: 'n', embeddable: true })).toContain('frame-ancestors *');
        expect(isEmbeddablePath(`/chat/${'a'.repeat(24)}`)).toBe(true);
        for (const path of ['/', '/login', '/chat/short', `/chat/${'a'.repeat(24)}/x`, '/api/webchat/' + 'a'.repeat(24)]) expect(isEmbeddablePath(path)).toBe(false);
    });

    it('a nonce is new for each request and hard to guess', () => {
        const nonces = new Set(Array.from({ length: 50 }, newNonce));
        expect(nonces.size).toBe(50);
        for (const nonce of nonces) expect(nonce).toMatch(/^[A-Za-z0-9+/=]{40,}$/);
    });
});

describe('the middleware hands the policy to the page', () => {
    it('sets the policy on the answer and the same nonce on the request the page is rendered from', async () => {
        process.env.SESSION_SECRET = 'a-test-secret-with-more-than-thirty-two-characters';
        const response = await middleware(new NextRequest('http://localhost:3000/login'));
        const csp = response.headers.get('Content-Security-Policy')!;
        const nonce = /'nonce-([^']+)'/.exec(csp)![1];
        // `NextResponse.next({ request })` carries the request headers as x-middleware-request-*.
        expect(response.headers.get('x-middleware-request-x-nonce')).toBe(nonce);
        expect(response.headers.get('x-middleware-request-content-security-policy')).toBe(csp);
        const other = await middleware(new NextRequest('http://localhost:3000/login'));
        expect(/'nonce-([^']+)'/.exec(other.headers.get('Content-Security-Policy')!)![1]).not.toBe(nonce);
    });

    it('a protected page without a session still goes to the sign-in', async () => {
        const response = await middleware(new NextRequest('http://localhost:3000/agenda'));
        expect(response.status).toBe(307);
        expect(response.headers.get('location')).toContain('/login');
    });
});
