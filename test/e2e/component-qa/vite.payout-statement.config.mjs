import path from 'node:path';
import { fileURLToPath } from 'node:url';
import base from './vite.config.mjs';

const fixture = fileURLToPath(new URL('.', import.meta.url));
export default { ...base, resolve: { ...base.resolve, alias: [
    { find: 'next/link', replacement: path.join(fixture, 'stub-next-link.tsx') },
    { find: '@/app/(dashboard)/financeiro/repasses/actions', replacement: path.join(fixture, 'stub-payout-statement.ts') },
    { find: '@/hooks/usePermissions', replacement: path.join(fixture, 'stub-payout-statement.ts') },
    ...base.resolve.alias,
] } };
