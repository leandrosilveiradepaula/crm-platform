import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { LOGO_MAX_BYTES, isAcceptedLogoDataUrl, isLogoTone } from '../src/config/brand';

const mocked = vi.hoisted(() => ({
    requireAuditedAdminAction: vi.fn(),
    settingsService: { getOrgSettings: vi.fn(), saveOrgSettings: vi.fn() },
}));

vi.mock('@/lib/admin-audit', () => ({ requireAuditedAdminAction: mocked.requireAuditedAdminAction }));
vi.mock('@/lib/server-authorization', () => ({ requirePermission: vi.fn() }));
vi.mock('@/lib/auth-server', () => ({ requireSessionContext: vi.fn() }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: vi.fn() }));
vi.mock('@/services/UserService', () => ({ UserService: {} }));
vi.mock('@/services/SettingsService', () => ({ SettingsService: mocked.settingsService }));
vi.mock('@/services/ServiceAgentDocumentService', () => ({ ServiceAgentDocumentService: {} }));
vi.mock('@/services/ServiceAgentLlmService', () => ({ ServiceAgentLlmService: {} }));
vi.mock('@/services/PaymentService', () => ({ PaymentService: { settings: async () => null } }));
vi.mock('@/services/LeadInactivityService', () => ({ LeadInactivityService: {} }));
vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));

import { saveOrgSettings, saveOrganizationLogo } from '../src/app/(dashboard)/settings/actions';

const ORG = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const bytes = (head: number[], size = 64) => { const out = new Uint8Array(size); out.set(head); return out; };
const dataUrl = (type: string, content: Uint8Array) => `data:image/${type};base64,${Buffer.from(content).toString('base64')}`;
const PNG = dataUrl('png', bytes([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]));

describe('organization logo upload validation', () => {
    it('accepts PNG, JPEG and WebP whose bytes match the declared type', () => {
        expect(isAcceptedLogoDataUrl(PNG)).toBe(true);
        expect(isAcceptedLogoDataUrl(dataUrl('jpeg', bytes([0xff, 0xd8, 0xff, 0xe0])))).toBe(true);
        expect(isAcceptedLogoDataUrl(dataUrl('webp', bytes([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50])))).toBe(true);
    });

    it('refuses SVG, mismatched bytes, remote URLs and files over the limit', () => {
        expect(isAcceptedLogoDataUrl(`data:image/svg+xml;base64,${Buffer.from('<svg onload="x()"/>').toString('base64')}`)).toBe(false);
        expect(isAcceptedLogoDataUrl(dataUrl('png', bytes([0xff, 0xd8, 0xff])))).toBe(false);
        expect(isAcceptedLogoDataUrl('https://example.invalid/logo.png')).toBe(false);
        expect(isAcceptedLogoDataUrl(dataUrl('png', bytes([0x89, 0x50, 0x4e, 0x47], LOGO_MAX_BYTES + 1)))).toBe(false);
        expect(isAcceptedLogoDataUrl(null)).toBe(false);
        expect(isLogoTone('light')).toBe(true);
        expect(isLogoTone('blue')).toBe(false);
    });
});

describe('organization logo actions', () => {
    beforeEach(() => {
        vi.resetAllMocks();
        mocked.requireAuditedAdminAction.mockResolvedValue({ organizationId: ORG });
        mocked.settingsService.getOrgSettings.mockResolvedValue({ name: 'Org', logo_url: PNG, logo_tone: 'light' });
        mocked.settingsService.saveOrgSettings.mockResolvedValue({ success: true });
    });

    it('stores a valid logo with its tone inside the caller organization', async () => {
        mocked.settingsService.getOrgSettings.mockResolvedValue({ name: 'Org' });
        await expect(saveOrganizationLogo({ dataUrl: PNG, tone: 'light' })).resolves.toEqual({ success: true });
        expect(mocked.requireAuditedAdminAction).toHaveBeenCalledWith('organization.save');
        expect(mocked.settingsService.saveOrgSettings).toHaveBeenCalledWith(ORG, { name: 'Org', logo_url: PNG, logo_tone: 'light' });
    });

    it('refuses an invalid file without writing, and removes the logo on null', async () => {
        const refused = await saveOrganizationLogo({ dataUrl: 'data:image/svg+xml;base64,PHN2Zy8+', tone: 'light' });
        expect(refused.success).toBe(false);
        expect(mocked.settingsService.saveOrgSettings).not.toHaveBeenCalled();
        await saveOrganizationLogo({ dataUrl: null });
        expect(mocked.settingsService.saveOrgSettings).toHaveBeenCalledWith(ORG, { name: 'Org' });
    });

    it('keeps the stored logo when the identity form is saved', async () => {
        await saveOrgSettings({ name: 'Nova', logo_url: 'https://example.invalid/old.png', logo_tone: 'dark' });
        expect(mocked.settingsService.saveOrgSettings).toHaveBeenCalledWith(ORG, { name: 'Nova', logo_url: PNG, logo_tone: 'light' });
    });
});

describe('organization logo in the menu', () => {
    it('shows the logo in the sidebar with a plate for dark logos', () => {
        const sidebar = readFileSync('src/components/layout/Sidebar.tsx', 'utf8');
        expect(sidebar).toContain('data-slot="crm-brand-logo"');
        expect(sidebar).toMatch(/logoTone === 'dark'/);
    });
});
