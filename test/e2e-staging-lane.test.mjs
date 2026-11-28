import { describe, expect, it, vi } from 'vitest';

// Synthetic staging lane configuration: Preview target (Vercel Hobby/Pro),
// dispatched by hand for one PR. Values are fictitious.
vi.hoisted(() => {
    process.env.CRM_QA_APPROVED_VERCEL_PROJECT_ID = 'prj_PlatformStagingSynthetic0000';
    process.env.CRM_QA_APPROVED_VERCEL_TEAM_ID = 'team_PlatformStagingSynthetic00';
    process.env.CRM_QA_APPROVED_BRANCH = 'claude/staging-synthetic';
    process.env.CRM_QA_APPROVED_REPOSITORY = 'example-owner/crm-platform';
    process.env.CRM_QA_APPROVED_PR_NUMBER = '7';
    process.env.CRM_QA_VERCEL_TARGET = 'preview';
});
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { assertProtectedQa, chooseApprovedDeployment, prepareQaPreview } from './e2e/prepare-qa-preview.mjs';
import { checkStagingTarget } from './e2e/hosted-qa/check-staging-target.mjs';

const sha = 'c'.repeat(40);
const projectId = 'prj_PlatformStagingSynthetic0000';
const branch = 'claude/staging-synthetic';
const preview = {
    id: 'dpl_StagingExample1',
    projectId,
    url: 'crm-platform-git-staging-synthetic.vercel.app',
    target: null,
    readyState: 'READY',
    createdAt: 1795000000000,
    meta: { githubCommitSha: sha, githubCommitRef: branch },
};

function makeEnv(dir, extra = {}) {
    const filename = join(dir, 'GITHUB_ENV');
    writeFileSync(filename, '');
    return {
        CRM_B4_BACKEND_ISOLATED: 'true',
        CRM_B4_VERCEL_PROJECT_ID: projectId,
        CRM_B4_VERCEL_TEAM_ID: 'team_PlatformStagingSynthetic00',
        CRM_B4_VERCEL_TOKEN: 'synthetic-unit-test-only-token',
        CRM_B4_EXPECTED_SHA: sha,
        CRM_B4_EXPECTED_BRANCH: branch,
        CRM_B4_PR_NUMBER: '7',
        GITHUB_EVENT_NAME: 'workflow_dispatch',
        GITHUB_REPOSITORY: 'example-owner/crm-platform',
        GITHUB_ENV: filename,
        ...extra,
    };
}

function vercel(indexes) {
    const calls = [];
    let n = 0;
    const fetchFn = async (input, options = {}) => {
        const url = new URL(input.toString());
        calls.push({ path: url.pathname, method: options.method || 'GET' });
        if (url.origin !== 'https://api.vercel.com') throw Error('Non-Vercel API call in staging test');
        if (url.pathname === '/v6/deployments') {
            const list = indexes[Math.min(n, indexes.length - 1)];
            n += 1;
            return { ok: true, json: async () => ({ deployments: list }) };
        }
        if (url.pathname.startsWith('/v13/deployments/')) return { ok: true, json: async () => ({ ...preview }) };
        if (url.pathname === '/v1/projects/' + projectId + '/protection-bypass') return { ok: true, json: async () => ({}) };
        throw Error('Unexpected endpoint ' + url.pathname);
    };
    return { fetchFn, calls };
}

describe('staging lane: Vercel Preview target, never production', () => {
    it('accepts a Preview (null target) deployment and still refuses production or staging-only records', () => {
        expect(chooseApprovedDeployment({ deployments: [preview] }, sha).id).toBe(preview.id);
        expect(chooseApprovedDeployment({ deployments: [{ ...preview, target: 'preview' }] }, sha).id).toBe(preview.id);
        expect(() => chooseApprovedDeployment({ deployments: [{ ...preview, target: 'production' }] }, sha))
            .toThrow('QA_STAGING_READY_FOR_REVIEWED_SHA_NOT_FOUND');
        expect(() => chooseApprovedDeployment({ deployments: [{ ...preview, meta: { ...preview.meta, githubCommitRef: 'main' } }] }, sha))
            .toThrow('QA_STAGING_READY_FOR_REVIEWED_SHA_NOT_FOUND');
    });

    it('allows only pull_request or workflow_dispatch events', () => {
        const dir = mkdtempSync(join(tmpdir(), 'crm-staging-events-'));
        try {
            expect(() => assertProtectedQa(makeEnv(dir))).not.toThrow();
            expect(() => assertProtectedQa(makeEnv(dir, { GITHUB_EVENT_NAME: 'push' })))
                .toThrow('QA_GITHUB_EVENT_NOT_APPROVED');
            expect(() => assertProtectedQa(makeEnv(dir, { GITHUB_EVENT_NAME: 'pull_request_target' })))
                .toThrow('QA_GITHUB_EVENT_NOT_APPROVED');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it('waits for the Git build of the exact SHA before creating any bypass', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'crm-staging-wait-'));
        try {
            const env = makeEnv(dir, { CRM_QA_DEPLOYMENT_WAIT_SECONDS: '600' });
            const mocked = vercel([[], [{ ...preview, readyState: 'BUILDING' }], [preview]]);
            const sleeps = [];
            const out = await prepareQaPreview(env, mocked.fetchFn, async (ms) => { sleeps.push(ms); });
            expect(out).toEqual({ deploymentId: preview.id, reviewedSha: sha, target: 'preview' });
            expect(sleeps).toHaveLength(2);
            expect(mocked.calls.map((c) => c.path)).toEqual([
                '/v6/deployments', '/v6/deployments', '/v6/deployments',
                '/v13/deployments/' + preview.id, '/v1/projects/' + projectId + '/protection-bypass',
            ]);
            expect(readFileSync(env.GITHUB_ENV, 'utf8')).toContain('CRM_E2E_BASE_URL=https://' + preview.url);
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });

    it('does not wait unless asked, and never retries a production-only index', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'crm-staging-nowait-'));
        try {
            const mocked = vercel([[{ ...preview, target: 'production' }]]);
            await expect(prepareQaPreview(makeEnv(dir), mocked.fetchFn, async () => {}))
                .rejects.toThrow('QA_STAGING_READY_FOR_REVIEWED_SHA_NOT_FOUND');
            expect(mocked.calls).toHaveLength(1);
            expect(readFileSync(join(dir, 'GITHUB_ENV'), 'utf8')).toBe('');
        } finally {
            rmSync(dir, { recursive: true, force: true });
        }
    });
});

describe('staging lane: Supabase target identity', () => {
    const ref = 'abcdefghijklmnopqrst';
    const jwt = (claims) => 'eyJhbGciOiJIUzI1NiJ9.' + Buffer.from(JSON.stringify(claims)).toString('base64url') + '.sig';
    const base = {
        CRM_STAGING_SUPABASE_PROJECT_REF: ref,
        CRM_STAGING_DB_URL: 'postgresql://postgres.' + ref + ':synthetic-password@aws-0-sa-east-1.pooler.supabase.com:5432/postgres',
        CRM_STAGING_SUPABASE_SERVICE_ROLE_KEY: 'sb_secret_synthetic_not_real',
    };

    it('approves the session pooler or direct URL of the same project only', () => {
        expect(checkStagingTarget(base)).toEqual({ ref, supabaseUrl: 'https://' + ref + '.supabase.co', connection: 'session-pooler' });
        expect(checkStagingTarget({ ...base, CRM_STAGING_DB_URL: 'postgresql://postgres:pw@db.' + ref + '.supabase.co:5432/postgres' }).connection)
            .toBe('direct');
        expect(checkStagingTarget({ ...base, CRM_STAGING_SUPABASE_SERVICE_ROLE_KEY: jwt({ ref, role: 'service_role' }) }).ref).toBe(ref);
    });

    it('refuses other projects, transaction pooler, forbidden refs and mismatched keys', () => {
        const other = 'zyxwvutsrqponmlkjihg';
        expect(() => checkStagingTarget({ ...base, CRM_STAGING_SUPABASE_PROJECT_REF: '' })).toThrow('STAGING_PROJECT_REF_NOT_CONFIGURED');
        expect(() => checkStagingTarget({ ...base, CRM_STAGING_DB_URL: base.CRM_STAGING_DB_URL.replace(ref, other) }))
            .toThrow('STAGING_DB_URL_NOT_THE_APPROVED_PROJECT');
        expect(() => checkStagingTarget({ ...base, CRM_STAGING_DB_URL: base.CRM_STAGING_DB_URL.replace(':5432', ':6543') }))
            .toThrow('STAGING_DB_URL_NOT_THE_APPROVED_PROJECT');
        expect(() => checkStagingTarget({ ...base, CRM_STAGING_DB_URL: 'postgresql://postgres@db.' + ref + '.supabase.co/postgres' }))
            .toThrow('STAGING_DB_URL_MISSING_OR_INVALID');
        expect(() => checkStagingTarget({ ...base, CRM_STAGING_DB_URL: 'https://example.invalid' }))
            .toThrow('STAGING_DB_URL_MISSING_OR_INVALID');
        expect(() => checkStagingTarget({ ...base, CRM_FORBIDDEN_SUPABASE_PROJECT_REFS: other + ', ' + ref }))
            .toThrow('STAGING_PROJECT_REF_IS_FORBIDDEN');
        expect(() => checkStagingTarget({ ...base, CRM_STAGING_SUPABASE_SERVICE_ROLE_KEY: '' })).toThrow('STAGING_SERVICE_KEY_MISSING');
        expect(() => checkStagingTarget({ ...base, CRM_STAGING_SUPABASE_SERVICE_ROLE_KEY: jwt({ ref: other, role: 'service_role' }) }))
            .toThrow('STAGING_SERVICE_KEY_NOT_THE_APPROVED_PROJECT');
        expect(() => checkStagingTarget({ ...base, CRM_STAGING_SUPABASE_SERVICE_ROLE_KEY: jwt({ ref, role: 'anon' }) }))
            .toThrow('STAGING_SERVICE_KEY_NOT_THE_APPROVED_PROJECT');
    });
});

describe('staging lane: workflow and deployment contract', () => {
    const wf = readFileSync(resolve(process.cwd(), '.github/workflows/crm-staging-qa.yml'), 'utf8');

    it('is manual, disabled by default, gated on green local QA of the exact SHA and never deploys', () => {
        expect(wf).toMatch(/^on:\n {2}workflow_dispatch:/m);
        expect(wf).not.toMatch(/^ {2}(push|pull_request|pull_request_target|schedule):/m);
        expect(wf).toContain("if: vars.CRM_STAGING_LANE == 'enabled'");
        expect(wf).toContain('.name == "CRM B4 real local authenticated QA"');
        expect(wf).toContain('.head.repo.full_name == $repo');
        expect(wf).toContain('cancel-in-progress: false');
        expect(wf).not.toContain('vercel deploy');
        expect(wf).not.toMatch(/--prod\b/);
        expect(wf).not.toMatch(/[a-z0-9]{20}\.supabase\.co/);
    });

    it('checks the Supabase identity before migrations and before Auth provisioning', () => {
        const check = wf.indexOf('node test/e2e/hosted-qa/check-staging-target.mjs');
        expect(check).toBeGreaterThan(0);
        expect(wf.indexOf('db push')).toBeGreaterThan(check);
        const recheck = wf.lastIndexOf('node test/e2e/hosted-qa/check-staging-target.mjs');
        expect(wf.indexOf('node test/e2e/provision-qa-auth.mjs')).toBeGreaterThan(recheck);
        expect(wf).toContain('scripts/verify_platform_bootstrap.sql');
        expect(wf).toContain('test "$migrations" = "$applied"');
        expect(wf).toContain('docs/ui/QA_SYNTHETIC_FIXTURES.sql');
    });

    it('keeps the bypass revocation, fail-closed smoke and screenshot-free receipt', () => {
        expect(wf).toContain('node test/e2e/prepare-qa-preview.mjs prepare');
        expect(wf).toContain('node test/e2e/prepare-qa-preview.mjs cleanup');
        expect(wf).toContain('if: always()');
        expect(wf).toContain("CRM_E2E_ENFORCE_PASS: 'true'");
        expect(wf).toContain("CRM_E2E_CAPTURE_SANITIZED: 'false'");
        expect(wf).toContain('results.json');
    });

    it('never lets a Git push deploy production from main', () => {
        const config = JSON.parse(readFileSync(resolve(process.cwd(), 'vercel.json'), 'utf8'));
        expect(config.git.deploymentEnabled.main).toBe(false);
    });
});
