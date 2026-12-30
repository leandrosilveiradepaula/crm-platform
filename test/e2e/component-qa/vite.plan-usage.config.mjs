import path from 'node:path';
import { fileURLToPath } from 'node:url';
import base from './vite.config.mjs';

const fixture = fileURLToPath(new URL('.', import.meta.url));
export default { ...base, resolve: { ...base.resolve, alias: [
    { find: '@/app/(dashboard)/settings/actions', replacement: path.join(fixture, 'stub-plan-usage.ts') },
    ...base.resolve.alias,
] } };
