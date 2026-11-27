import { describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import {
    DEFAULT_ORGANIZATION_BRAND,
    OWN_BILLING_ENTITY_VALUE,
    PLATFORM_ASSETS,
    documentFooter,
    resolveOrganizationBrand,
} from '../src/config/brand';

describe('central platform and organization identity', () => {
    it('falls back to neutral defaults when an organization has no identity settings', () => {
        expect(resolveOrganizationBrand(null)).toEqual(DEFAULT_ORGANIZATION_BRAND);
        expect(resolveOrganizationBrand({ name: '   ', logo_url: '' })).toEqual(DEFAULT_ORGANIZATION_BRAND);
    });

    it('uses organization settings for name, legal data and logo', () => {
        const brand = resolveOrganizationBrand({ name: 'Aurora Tecnologia', cnpj: '12345678000190', ie: '123', logo_url: 'https://example.invalid/logo.png' });
        expect(brand).toMatchObject({ displayName: 'Aurora Tecnologia', legalName: 'Aurora Tecnologia', cnpj: '12345678000190', stateRegistration: '123', logoUrl: 'https://example.invalid/logo.png', usesDefaultLogo: false });
        expect(resolveOrganizationBrand({ name: 'Aurora', legal_name: 'Aurora Ltda' }).legalName).toBe('Aurora Ltda');
        expect(documentFooter(brand, 'Confidencial')).toBe('Aurora Tecnologia - Confidencial');
    });

    it('ships every bundled neutral asset', () => {
        for (const asset of Object.values(PLATFORM_ASSETS)) expect(existsSync(`public${asset}`)).toBe(true);
    });

    it('keeps the imported own-billing data value only as a named compatibility constant', () => {
        expect(OWN_BILLING_ENTITY_VALUE).toBe('infodive');
    });

    it('has no source-company identity literals outside the compatibility constant', () => {
        const files = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', 'src', 'public'], { encoding: 'utf8' })
            .split('\n').filter(Boolean);
        expect(files.filter((f) => /infodive/i.test(f))).toEqual([]);
        const offenders = files.filter((f) => f !== 'src/config/brand.ts' && /\.(tsx?|css|md|json)$/.test(f))
            .filter((f) => /infodive|05\.613\.186/i.test(readFileSync(f, 'utf8')));
        expect(offenders).toEqual([]);
    });
});
