import type { BillingSendCode } from '@/services/WhatsAppService';

/** What the team reads when a billing message to the patient (or the financial guardian) is refused. */
export const BILLING_SEND_REFUSALS: Record<BillingSendCode, string> = {
    patient_unavailable: 'Não foi possível conferir o cadastro do paciente. Nada foi enviado.',
    phone_missing: 'Não há um telefone válido para o WhatsApp.',
    consent_missing_or_revoked: 'Registre antes a autorização de cobranças por WhatsApp, do paciente ou do responsável financeiro.',
    phone_changed_since_consent: 'O telefone mudou desde a autorização. Confirme a autorização para o número atual.',
    whatsapp_unavailable: 'Não foi possível verificar a conexão do WhatsApp.',
    whatsapp_not_connected: 'O WhatsApp do CRM não está conectado.',
    number_not_allowed_by_test_mode: 'Modo de teste ligado: este número não está na lista autorizada em Configurações → Canais.',
    conversation_unavailable: 'Não foi possível abrir a conversa do paciente.',
    approved_template_required_outside_24h: 'Já passaram 24 horas da última mensagem do contato.',
    message_too_long: 'A mensagem excede o limite do WhatsApp.',
    provider_send_failed: 'O envio falhou. Confira a conversa antes de tentar novamente.',
};
