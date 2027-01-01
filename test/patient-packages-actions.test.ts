import { beforeEach, describe, expect, it, vi } from 'vitest';

const fixture = vi.hoisted(() => ({
    role: 'finance', auditFails: false, order: [] as string[],
}));

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/server-authorization', async () => {
    const { roleAllowsPermission } = await import('@/lib/permission-matrix');
    return { requirePermission: async (permission: Parameters<typeof roleAllowsPermission>[1]) => {
        if (!roleAllowsPermission(fixture.role, permission)) throw new Error('forbidden');
        return { organizationId: 'org', userId: 'user', role: fixture.role };
    } };
});
vi.mock('@/lib/financial-audit', () => ({
    requireFinancialAudit: async (_context: unknown, action: string) => {
        fixture.order.push(`audit:${action}`);
        if (fixture.auditFails) throw new Error('Não foi possível registrar a auditoria. Nada foi alterado.');
    },
    financialAuditBlock: async (_context: unknown, action: string) => {
        fixture.order.push(`audit:${action}`);
        return fixture.auditFails ? { success: false as const, error: 'Não foi possível registrar a auditoria. Nada foi alterado.' } : null;
    },
}));
vi.mock('@/services/PatientPackageService', () => ({ PatientPackageService: {
    sendPix: async () => { fixture.order.push('send'); return { ok: true, mode: 'crm' }; },
    saveCatalog: async (_org: string, items: unknown[]) => { fixture.order.push('save'); return items; },
    catalog: async () => [{ label: 'Pacote', amountCents: 10_000 }],
} }));
vi.mock('@/services/PixBankStatementService', () => ({ PixBankStatementService: {} }));

import { getPackageCatalog, savePackageCatalog, sendPackagePix } from '../src/app/(dashboard)/financeiro/pacotes/actions';

const SALE = '00000000-0000-4000-8000-0000000000b1';

beforeEach(() => { fixture.role = 'finance'; fixture.auditFails = false; fixture.order = []; });

describe('package actions: Pix by WhatsApp and catalog', () => {
    it('records the audit before sending the Pix', async () => {
        await expect(sendPackagePix(SALE)).resolves.toEqual({ ok: true, mode: 'crm' });
        expect(fixture.order).toEqual(['audit:package.send_whatsapp', 'send']);
    });

    it('does not send when the audit cannot be written, and refuses a malformed id before anything else', async () => {
        fixture.auditFails = true;
        await expect(sendPackagePix(SALE)).resolves.toMatchObject({ ok: false, message: expect.stringContaining('auditoria') });
        expect(fixture.order).toEqual(['audit:package.send_whatsapp']);
        fixture.order = [];
        await expect(sendPackagePix('x')).resolves.toMatchObject({ ok: false });
        expect(fixture.order).toEqual([]);
    });

    it('lets only who confirms billing send the Pix or change the catalog, but anyone who views billing read it', async () => {
        fixture.role = 'manager';
        await expect(sendPackagePix(SALE)).rejects.toThrow('forbidden');
        await expect(savePackageCatalog([{ label: 'Pacote', amount: '100,00' }])).resolves.toMatchObject({ success: false });
        expect(fixture.order).toEqual([]);
        await expect(getPackageCatalog()).resolves.toMatchObject({ success: true });
    });

    it('saves the catalog after its audit row and stops when the audit fails', async () => {
        await expect(savePackageCatalog([{ label: 'Pacote', amount: '100,00' }])).resolves.toMatchObject({ success: true });
        expect(fixture.order).toEqual(['audit:package.catalog_save', 'save']);
        fixture.order = []; fixture.auditFails = true;
        await expect(savePackageCatalog([])).resolves.toMatchObject({ success: false });
        expect(fixture.order).toEqual(['audit:package.catalog_save']);
    });
});
