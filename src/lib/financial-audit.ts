import { createAdminClient } from './supabase/admin';

/** Reviewed literal names for money-related actions; the log never holds names, amounts or free text. */
export type FinancialAuditAction =
  | 'payout.settings_save' | 'payout.alert_resend' | 'payout.mark_paid'
  | 'plan.settle' | 'plan.clear'
  | 'balance.confirm_received' | 'balance.settle_credit' | 'balance.issue_pix' | 'balance.resolve_review'
  | 'pix.confirm_received' | 'pix.manual_delivery_confirm' | 'pix.manual_delivery_cancel' | 'pix.send_whatsapp'
  | 'ofx.account_create' | 'ofx.account_toggle' | 'ofx.import' | 'ofx.confirm' | 'ofx.link_paid' | 'ofx.partial'
  | 'review.credit' | 'refund.record' | 'receipt.extract';

/**
 * Records who did a financial action, after it succeeded. Best effort by design: the money change is already made
 * (and its own rows hold the actor), so a log failure must not make the screen report a failed payment.
 * `reference` is an id of the thing touched, never personal data.
 */
export async function recordFinancialAudit(
  context: { organizationId: string; userId: string },
  action: FinancialAuditAction,
  reference?: string | null,
): Promise<void> {
  try {
    const { error } = await createAdminClient().from('audit_logs').insert({
      user_name: context.userId,
      organization_id: context.organizationId,
      action: 'finance.' + action,
      details: reference ? `ref ${reference.slice(0, 64)}` : 'financial action recorded',
      category: 'financial',
    });
    if (error) console.error('financial audit failed', action);
  } catch {
    console.error('financial audit failed', action);
  }
}
