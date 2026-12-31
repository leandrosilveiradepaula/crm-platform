import type { NextConfig } from "next";

/**
 * The static part of a Content-Security-Policy: no plug-ins, no rewritten base address. The script rule
 * needs a new nonce per request, so the middleware (src/middleware.ts, rules in src/config/csp.ts) sets
 * the complete policy on every page and replaces this one; this copy only covers what the middleware
 * does not run for. Style rules are left out on purpose: components set inline styles.
 */
const CSP_BASE = "object-src 'none'; base-uri 'self'";

/** Headers every page gets. The CRM never runs inside another site's frame (clickjacking). */
const SECURITY_HEADERS = [
  // Browsers keep to https for a year after the first visit. Without includeSubDomains or preload: other
  // subdomains of the clinic's domain are not ours to decide.
  { key: 'Strict-Transport-Security', value: 'max-age=31536000' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  // The simulator records audio notes in the browser; nothing uses the camera or location.
  { key: 'Permissions-Policy', value: 'camera=(), geolocation=(), payment=(), microphone=(self)' },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // unzipper (used by exceljs to read spreadsheets) loads the AWS SDK only for S3 sources, which the app never uses.
  // Left out of the bundle, it is read from node_modules at run time and that optional require is never reached.
  serverExternalPackages: ['unzipper'],
  experimental: {
    // Simulator audio notes (Configurações → Canais) go through a server action, up to 4 MB.
    serverActions: { bodySizeLimit: '5mb' },
  },
  async headers() {
    return [
      {
        // Everything except the site chat page.
        source: '/((?!chat/).*)',
        headers: [
          ...SECURITY_HEADERS,
          { key: 'X-Frame-Options', value: 'DENY' },
          // Forms and server actions only post to this site.
          { key: 'Content-Security-Policy', value: `${CSP_BASE}; form-action 'self'; frame-ancestors 'none'` },
        ],
      },
      {
        // The service worker of the installable app is always checked for a new version.
        source: '/sw.js',
        headers: [
          { key: 'Cache-Control', value: 'no-cache, no-store, must-revalidate' },
          { key: 'Content-Type', value: 'application/javascript; charset=utf-8' },
        ],
      },
      {
        // The site chat is embedded by webchat.js on the clinic's own site, in an iframe.
        source: '/chat/:key*',
        headers: [
          ...SECURITY_HEADERS,
          { key: 'Content-Security-Policy', value: `${CSP_BASE}; frame-ancestors *` },
        ],
      },
    ];
  },
};

export default nextConfig;
