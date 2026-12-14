import type { NextConfig } from "next";

/** Headers every page gets. The CRM never runs inside another site's frame (clickjacking). */
const SECURITY_HEADERS = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  // The simulator records audio notes in the browser; nothing uses the camera or location.
  { key: 'Permissions-Policy', value: 'camera=(), geolocation=(), payment=(), microphone=(self)' },
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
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
          { key: 'Content-Security-Policy', value: "frame-ancestors 'none'" },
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
          { key: 'Content-Security-Policy', value: 'frame-ancestors *' },
        ],
      },
    ];
  },
};

export default nextConfig;
