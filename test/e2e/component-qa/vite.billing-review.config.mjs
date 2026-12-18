import path from 'node:path';
import { fileURLToPath } from 'node:url';
import base from './vite.config.mjs';

const fixture = fileURLToPath(new URL('.', import.meta.url));
export default { ...base, resolve: { ...base.resolve, alias: [
    { find: 'next/link', replacement: path.join(fixture, 'stub-next-link.tsx') },
    { find: '@/app/(dashboard)/agenda/actions', replacement: path.join(fixture, 'stub-billing-review.ts') },
    { find: '@/hooks/usePermissions', replacement: path.join(fixture, 'stub-billing-review.ts') },
    ...base.resolve.alias,
] } };
