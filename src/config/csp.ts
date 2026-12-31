/**
 * Content-Security-Policy of the pages, built per request.
 *
 * Scripts: only this site's own files and the ones the framework starts with this request's nonce
 * (`strict-dynamic` lets those load their own chunks). An injected `<script>` or an inline handler
 * has no nonce and does not run, which is what stops stored and reflected XSS. Styles are left
 * without a rule on purpose: the interface sets inline styles from components and a style rule
 * would break pages while protecting little.
 *
 * Every page is rendered on demand (none is static), which is what lets the framework put the
 * nonce on its own scripts; a static page would have none and stop working under this policy.
 */

/** The part that does not depend on the request. */
const BASE = ["object-src 'none'", "base-uri 'self'", "form-action 'self'"];

export interface CspOptions {
    nonce: string;
    /** The site chat page is embedded in the clinic's own site; every other page may not be framed. */
    embeddable?: boolean;
    /** The development server needs `eval` for its error overlay; production never does. */
    development?: boolean;
    /**
     * Emergency switch (`CRM_CSP_SCRIPT_RULE=off`): leaves the script rule out, keeping the other protections,
     * if a page ever breaks under it. See docs/OPERATIONS_RUNBOOKS.md.
     */
    scriptRule?: boolean;
}

export function buildCsp({ nonce, embeddable = false, development = false, scriptRule = true }: CspOptions): string {
    const script = ["script-src 'self'", `'nonce-${nonce}'`, "'strict-dynamic'", ...(development ? ["'unsafe-eval'"] : [])].join(' ');
    return [...BASE, embeddable ? 'frame-ancestors *' : "frame-ancestors 'none'", ...(scriptRule ? [script] : [])].join('; ');
}

/** A new, unpredictable nonce for one request (base64 of a random UUID). */
export function newNonce(): string {
    return btoa(crypto.randomUUID());
}

/** The site chat page (`/chat/<key>`) is the one page meant to sit inside another site's frame. */
export function isEmbeddablePath(pathname: string): boolean {
    return /^\/chat\/[a-f0-9]{24}$/.test(pathname);
}
