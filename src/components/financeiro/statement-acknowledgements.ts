import type { PixOfxReviewReason } from '@/services/PixBankStatementService';

/** What a person states, after checking the bank, before a flagged credit is used. */
export const ACKNOWLEDGEMENTS: Record<PixOfxReviewReason, string> = {
    possible_shifted_duplicate: 'Conferi no banco: são dois recebimentos diferentes, não o mesmo lançamento com outra data.',
    possible_manual_payment: 'Conferi no banco: este crédito é um recebimento novo, e não o de uma cobrança já baixada.',
    same_fitid: 'Conferi no banco: este crédito tem o mesmo identificador de outro já conciliado, mas é um recebimento diferente.',
    before_charge: 'Este Pix chegou antes de a cobrança ser criada. Conferi que ele é o pagamento dela.',
};
