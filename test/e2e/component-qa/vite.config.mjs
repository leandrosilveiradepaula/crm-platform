import { defineConfig } from 'vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const fixture = fileURLToPath(new URL('.', import.meta.url));
const repository = path.resolve(fixture, '../../..');

export default defineConfig({
    root: fixture,
    resolve: {
        alias: [
            { find: '@/app/(dashboard)/agenda/appointment-price-actions', replacement: path.join(fixture, 'stub-appointment-price-actions.ts') },
            { find: '@/app/(dashboard)/leads/payment-preference-actions', replacement: path.join(fixture, 'stub-monthly-due-day-actions.ts') },
            {
                find: '@/app/(dashboard)/activities/actions',
                replacement: path.join(fixture, 'stub-activities-actions.ts'),
            },
            { find: '@/app/(dashboard)/goals/actions', replacement: path.join(fixture, 'stub-goals-actions.ts') },
            { find: '@/app/(dashboard)/automations/actions', replacement: path.join(fixture, 'stub-automations-actions.ts') },
            { find: 'next/navigation', replacement: path.join(fixture, 'stub-next-navigation.ts') },
            { find: /^@\//, replacement: path.join(repository, 'src') + '/' },
        ],
    },
    // web-push is server-only (Node https); harness pages that reach the
    // services' import graph never run it, so it is not pre-bundled for the browser.
    optimizeDeps: { exclude: ['web-push'] },
    server: {
        host: '127.0.0.1',
        port: 4178,
        strictPort: true,
        fs: { allow: [repository] },
    },
});
