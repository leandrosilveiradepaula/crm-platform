import { defineConfig } from 'vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const fixture = fileURLToPath(new URL('.', import.meta.url));
const repository = path.resolve(fixture, '../../..');
const stub = path.join(fixture, 'stub.jsx');

export default defineConfig({
    root: fixture,
    resolve: {
        alias: [
            { find: 'next/link', replacement: path.join(fixture, 'link.jsx') },
            { find: 'next/navigation', replacement: stub },
            { find: '@/app/(dashboard)/agenda/actions', replacement: stub },
            { find: '@/components/inbox/SchedulingSheet', replacement: stub },
            { find: '@/components/agenda/AgendaBooking', replacement: stub },
            { find: '@/components/agenda/AgendaClosedTimes', replacement: stub },
            { find: '@/components/agenda/AppointmentPriceEditor', replacement: stub },
            { find: '@/components/agenda/AppointmentPlanPanel', replacement: stub },
            { find: '@/components/agenda/BillingReviewLink', replacement: stub },
            { find: '@/components/agenda/UndoAttendanceDialog', replacement: stub },
            { find: '@/components/financeiro/announce-rebuild', replacement: stub },
            { find: '@/hooks/usePermissions', replacement: stub },
            { find: /^@\//, replacement: path.join(repository, 'src') + '/' },
        ],
    },
    server: { host: '127.0.0.1', port: 4192, strictPort: true, fs: { allow: [repository] } },
});
