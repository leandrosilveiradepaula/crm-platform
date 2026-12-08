import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { availableSlots, matchingProfessionals, newProfessional, prefers, restrictedUnitOf, sanitizeSchedulingSettings } from '../src/config/scheduling';
import {
    EMPTY_PROFESSIONAL_RECORD, clinicaTotalProfessionalCopy, fillFromClinicaTotal, looksLikeMobile, sanitizeProfessionalRecord,
} from '../src/config/professional-profile';

const read = (file: string) => readFileSync(file, 'utf8');

const settings = sanitizeSchedulingSettings({
    provider: 'crm',
    services: [{ id: 'psi', name: 'Psicoterapia', durationMinutes: 50 }],
    professionals: [
        { ...newProfessional('ana', 'Ana', ['psi']), onlineMinAge: 16, preferredAgeMin: 18 },
        { ...newProfessional('bia', 'Bia', ['psi']), preferredAgeMax: 17 },
        { ...newProfessional('caio', 'Caio', ['psi']), acceptsNewPatients: false },
    ],
    restrictedUnits: [{ name: 'Pão dos Pobres', rule: 'Só acolhimento institucional' }, { name: 'pão dos pobres', rule: 'duplicada' }],
    hours: [[], [{ start: '08:00', end: '12:00' }], [], [], [], [], []],
    minNoticeHours: 0,
});

describe('Professional rules from the clinic spreadsheet', () => {
    it('keeps the new fields and defaults old records to taking new patients', () => {
        expect(settings.professionals[0]).toMatchObject({ onlineMinAge: 16, preferredAgeMin: 18, preferredAgeMax: null, acceptsNewPatients: true, profession: '', notes: '' });
        expect(sanitizeSchedulingSettings({ professionals: [{ id: 'x', name: 'X' }] }).professionals[0]).toMatchObject({ acceptsNewPatients: true, onlineMinAge: null });
        expect(settings.restrictedUnits).toEqual([{ name: 'Pão dos Pobres', rule: 'Só acolhimento institucional' }]);
        expect(restrictedUnitOf(settings, 'PAO DOS POBRES')?.rule).toBe('Só acolhimento institucional');
        expect(restrictedUnitOf(settings, 'Zona Norte')).toBeNull();
    });

    it('never offers who stopped taking new patients, and online only from the online age', () => {
        expect(matchingProfessionals(settings, { serviceId: 'psi' }).map((item) => item.id)).toEqual(['ana', 'bia']);
        expect(matchingProfessionals(settings, { serviceId: 'psi', age: 20, modality: 'online' }).map((item) => item.id)).toEqual(['ana']);
        expect(matchingProfessionals(settings, { serviceId: 'psi', age: 15, modality: 'online' })).toEqual([]);
        expect(availableSlots(settings, { serviceId: 'psi', now: Date.UTC(2026, 11, 6, 12) }).some((slot) => slot.professionalId === 'caio')).toBe(false);
    });

    it('puts the preferred public first without excluding the others', () => {
        expect(matchingProfessionals(settings, { serviceId: 'psi', age: 10 }).map((item) => item.id)).toEqual(['bia', 'ana']);
        expect(matchingProfessionals(settings, { serviceId: 'psi', age: 30 }).map((item) => item.id)).toEqual(['ana', 'bia']);
        expect(prefers({ preferredAgeMin: null, preferredAgeMax: null }, 10)).toBe(false);
    });

    it('the assistant is told the restricted unit and refused if it picks it', () => {
        const runtime = read('src/config/service-flow-runtime.ts');
        expect(runtime).toContain('Não ofereça ao público geral; registre outra unidade.');
        expect(runtime).toContain("formato: { type: 'string', enum: ['presencial', 'online']");
    });
});

describe('Complete record of each professional', () => {
    const detail = {
        codigo_pessoa: 101, nome: 'ANA DE SOUZA LIMA', sexo: 'F', cpf_cnpj: '000.000.000-00', fone_1: '(51) 99999-0000', email: 'ANA@EXAMPLE.INVALID',
        nascimento: '1990-02-03T00:00:00.000Z', endereco: 'RUA A', numero: '10', bairro: 'CENTRO', cidade: 'PORTO ALEGRE', uf: 'rs', cep: '90000-000',
        data_cadastro: '2020-01-02T10:00:00.000Z', ultima_alteracao_data: '2026-11-01T00:00:00.000Z', especialidade: 'PSICOLOGIA',
    };
    const extra = { profissionais_convenios: [{ nome_convenio: 'UNIMED' }, { nome_convenio: 'CASSI' }], profissionais_servicos: [{ nome_servico: 'PSICOTERAPIA INDIVIDUAL' }, { nome_servico: 'PSICOTERAPIA INDIVIDUAL' }] };

    it('reads everything the Clínica Total has, in readable form', () => {
        const copy = clinicaTotalProfessionalCopy(detail, extra, '2026-12-07T12:00:00.000Z')!;
        expect(copy).toMatchObject({
            code: 101, fullName: 'Ana de Souza Lima', email: 'ana@example.invalid', phone: '(51) 99999-0000', birthDate: '1990-02-03', sex: 'F',
            specialty: 'Psicologia', since: '2020-01-02', changedAt: '2026-11-01', insurances: ['Unimed', 'Cassi'], services: ['Psicoterapia Individual'],
            address: { street: 'Rua A', number: '10', district: 'Centro', city: 'Porto Alegre', state: 'RS', zip: '90000-000' },
        });
        expect(clinicaTotalProfessionalCopy({ nome: 'x' }, null, 'x')).toBeNull();
    });

    it('fills only empty fields: an edit of the team is never overwritten', () => {
        const copy = clinicaTotalProfessionalCopy(detail, extra, '2026-12-07T12:00:00.000Z')!;
        const mine = sanitizeProfessionalRecord({ ...EMPTY_PROFESSIONAL_RECORD, email: 'nova@example.invalid', license: 'CRP 07/0000' });
        const merged = fillFromClinicaTotal(mine, copy);
        expect(merged.email).toBe('nova@example.invalid');
        expect(merged.license).toBe('CRP 07/0000');
        expect(merged.phone).toBe('(51) 99999-0000');
        expect(merged.insurances).toEqual(['Unimed', 'Cassi']);
    });

    it('cleans what is typed and recognizes a mobile for WhatsApp', () => {
        expect(sanitizeProfessionalRecord({ email: 'not-an-email', birthDate: 'ontem', sex: 'x', insurances: ['A', 'A', ''] })).toMatchObject({ email: '', birthDate: '', sex: '', insurances: ['A'] });
        expect(looksLikeMobile('(51) 99999-0000')).toBe(true);
        expect(looksLikeMobile('+55 51 99999-0000')).toBe(true);
        expect(looksLikeMobile('(51) 3333-0000')).toBe(false);
    });

    it('keeps the personal data on the server, for administrators only, read-only in the Clínica Total', () => {
        const sql = read('supabase/migrations/20261220000000_platform_professional_profiles.sql');
        expect(sql).toContain('ENABLE ROW LEVEL SECURITY');
        expect(sql).toContain('REVOKE ALL ON TABLE public.professional_profiles FROM authenticated');
        const actions = read('src/app/(dashboard)/settings/professional-profile-actions.ts');
        expect(actions).toContain("requirePermission('settings:manage_organization')");
        expect(actions).toContain("requireAuditedAdminAction('scheduling.professional_profile.save')");
        const service = read('src/services/ClinicaTotalService.ts');
        expect(service).not.toMatch(/method: '(POST|PUT|PATCH|DELETE)'/);
        expect(read('src/app/api/cron/appointment-reminders/route.ts')).toContain('ProfessionalProfileService.syncAll()');
        // The WhatsApp is filled only by the daily run, never by a screen that may still hold old settings.
        expect(read('src/services/ProfessionalProfileService.ts')).toContain('syncFromClinicaTotal(row.organization_id, { fillWhatsApp: true, schedule: true })');
    });
});

describe('Professionals who attend only online', () => {
    const online = sanitizeSchedulingSettings({
        services: [{ id: 'psi', name: 'Psicoterapia', durationMinutes: 50 }],
        professionals: [
            { ...newProfessional('ana', 'Ana', ['psi']), attendsInPerson: false, onlineMinAge: 16 },
            newProfessional('bia', 'Bia', ['psi']),
        ],
    });
    it('defaults to attending in person and keeps the switch', () => {
        expect(online.professionals.map((item) => item.attendsInPerson)).toEqual([false, true]);
        expect(sanitizeSchedulingSettings({ professionals: [{ id: 'x', name: 'X' }] }).professionals[0].attendsInPerson).toBe(true);
    });
    it('is never offered at a unit or in person, only online', () => {
        const ids = (need: Parameters<typeof matchingProfessionals>[1]) => matchingProfessionals(online, need).map((item) => item.id);
        expect(ids({ serviceId: 'psi', modality: 'in_person' })).toEqual(['bia']);
        expect(ids({ serviceId: 'psi', unit: 'Zona Norte' })).toEqual(['bia']);
        expect(ids({ serviceId: 'psi', modality: 'online', age: 30 })).toEqual(['ana']);
        expect(ids({ serviceId: 'psi' })).toEqual(['ana', 'bia']);
    });
});
