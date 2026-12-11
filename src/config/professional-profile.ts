/**
 * Complete record of a professional, kept by the CRM so its base can replace
 * the Clínica Total's one day. Personal data of the clinic's team: stored in
 * a server-only table and shown only in Configurações → Agenda to who
 * manages the organization. `record` is what the team edits; `clinicaTotal`
 * is the last copy read from there (read-only), used to fill empty fields.
 */
export interface ProfessionalAddress { street: string; number: string; district: string; city: string; state: string; zip: string }
export interface ProfessionalRecord {
    fullName: string;
    specialty: string;
    /** Professional council registration (CRP, CRM, CRFa…). */
    license: string;
    email: string;
    phone: string;
    cpf: string;
    /** YYYY-MM-DD or empty. */
    birthDate: string;
    sex: '' | 'F' | 'M';
    address: ProfessionalAddress;
    /** Health plans the professional attends. */
    insurances: string[];
    /** Services as named in the Clínica Total. */
    services: string[];
    /** Since when the professional is in the clinic (YYYY-MM-DD or empty). */
    since: string;
}
export interface ProfessionalClinicaTotalCopy extends Omit<ProfessionalRecord, 'license'> {
    code: number;
    readAt: string;
    changedAt: string;
}
export interface ProfessionalProfile {
    professionalId: string;
    record: ProfessionalRecord;
    clinicaTotal: ProfessionalClinicaTotalCopy | null;
    updatedAt: string | null;
}

/** Existing names remain available for deliberate import into the central plan list. */
export function unregisteredProfessionalPlans(profiles: Iterable<ProfessionalProfile>, plans: readonly { name: string }[]): string[] {
    const key = (value: string) => value.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();
    const known = new Set(plans.map((plan) => key(plan.name)));
    const result: string[] = [];
    for (const profile of profiles) {
        for (const raw of [...profile.record.insurances, ...(profile.clinicaTotal?.insurances ?? [])]) {
            const name = raw.replace(/\s+/g, ' ').trim();
            const normalized = key(name);
            if (!normalized || known.has(normalized)) continue;
            known.add(normalized);
            result.push(name);
        }
    }
    return result.sort((a, b) => a.localeCompare(b, 'pt-BR'));
}

export const EMPTY_ADDRESS: ProfessionalAddress = Object.freeze({ street: '', number: '', district: '', city: '', state: '', zip: '' }) as ProfessionalAddress;
export const EMPTY_PROFESSIONAL_RECORD: ProfessionalRecord = Object.freeze({
    fullName: '', specialty: '', license: '', email: '', phone: '', cpf: '', birthDate: '', sex: '', address: EMPTY_ADDRESS, insurances: [], services: [], since: '',
}) as ProfessionalRecord;

const str = (value: unknown, max = 120) => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, max) : typeof value === 'number' ? String(value) : '');
const day = (value: unknown) => { const text = str(value, 30); return /^\d{4}-\d{2}-\d{2}/.test(text) ? text.slice(0, 10) : ''; };
const list = (value: unknown) => [...new Set((Array.isArray(value) ? value : []).map((item) => str(item, 120)).filter(Boolean))].slice(0, 60);
const sexOf = (value: unknown): ProfessionalRecord['sex'] => { const text = str(value, 2).toUpperCase(); return text === 'F' || text === 'M' ? text : ''; };

export function sanitizeProfessionalRecord(input: unknown): ProfessionalRecord {
    const raw = (input && typeof input === 'object' ? input : {}) as Record<string, unknown>;
    const address = (raw.address && typeof raw.address === 'object' ? raw.address : {}) as Record<string, unknown>;
    const email = str(raw.email, 160).toLowerCase();
    return {
        fullName: str(raw.fullName),
        specialty: str(raw.specialty),
        license: str(raw.license, 40),
        email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) ? email : '',
        phone: str(raw.phone, 25).replace(/[^\d+()\s-]/g, ''),
        cpf: str(raw.cpf, 20).replace(/[^\d.\-/]/g, ''),
        birthDate: day(raw.birthDate),
        sex: sexOf(raw.sex),
        address: { street: str(address.street), number: str(address.number, 20), district: str(address.district), city: str(address.city), state: str(address.state, 2).toUpperCase(), zip: str(address.zip, 10) },
        insurances: list(raw.insurances),
        services: list(raw.services),
        since: day(raw.since),
    };
}

const titleCase = (text: string) => text.toLowerCase().replace(/(^|\s)(\p{L})/gu, (_, space: string, letter: string) => space + letter.toUpperCase())
    .replace(/\s(De|Da|Do|Das|Dos|E)(?=\s)/g, (word) => word.toLowerCase());

/** What the Clínica Total says of one professional: `GET pessoa/{id}` plus the list with dados_adicionais_profissional. */
export function clinicaTotalProfessionalCopy(detail: Record<string, unknown>, extra: Record<string, unknown> | null, readAt: string): ProfessionalClinicaTotalCopy | null {
    const code = Number(detail?.codigo_pessoa);
    if (!Number.isInteger(code) || code <= 0) return null;
    const named = (rows: unknown, key: string) => list((Array.isArray(rows) ? rows : []).map((row) => titleCase(str((row as Record<string, unknown>)?.[key]))));
    const record = sanitizeProfessionalRecord({
        fullName: titleCase(str(detail.nome)),
        specialty: titleCase(str(detail.especialidade ?? extra?.especialidade)),
        email: detail.email,
        phone: detail.fone_1,
        cpf: detail.cpf_cnpj,
        birthDate: detail.nascimento,
        sex: detail.sexo ?? extra?.sexo,
        address: { street: titleCase(str(detail.endereco)), number: detail.numero, district: titleCase(str(detail.bairro)), city: titleCase(str(detail.cidade)), state: detail.uf, zip: detail.cep },
        insurances: named(extra?.profissionais_convenios, 'nome_convenio'),
        services: named(extra?.profissionais_servicos, 'nome_servico'),
        since: detail.data_cadastro,
    });
    const { license: _license, ...rest } = record;
    void _license;
    return { ...rest, code, readAt, changedAt: day(detail.ultima_alteracao_data) };
}

/** Fills only the empty fields of the team's record with what the Clínica Total has; never overwrites an edit. */
export function fillFromClinicaTotal(record: ProfessionalRecord, copy: ProfessionalClinicaTotalCopy): ProfessionalRecord {
    const pick = (mine: string, theirs: string) => mine || theirs;
    const address = Object.values(record.address).some(Boolean) ? record.address : copy.address;
    return {
        ...record,
        fullName: pick(record.fullName, copy.fullName),
        specialty: pick(record.specialty, copy.specialty),
        email: pick(record.email, copy.email),
        phone: pick(record.phone, copy.phone),
        cpf: pick(record.cpf, copy.cpf),
        birthDate: pick(record.birthDate, copy.birthDate),
        sex: record.sex || copy.sex,
        address,
        insurances: record.insurances.length ? record.insurances : copy.insurances,
        services: record.services.length ? record.services : copy.services,
        since: pick(record.since, copy.since),
    };
}

/** A Brazilian mobile number (with or without 55), usable as the professional's WhatsApp. */
export function looksLikeMobile(phone: string): boolean {
    const digits = phone.replace(/\D/g, '').replace(/^55(?=\d{11}$)/, '');
    return /^\d{2}9\d{8}$/.test(digits);
}
