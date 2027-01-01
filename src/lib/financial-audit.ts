import { createAdminClient } from './supabase/admin';

/** Reviewed literal names for money-related actions; the log never holds names, amounts or free text. */
export type FinancialAuditAction =
  | 'payout.settings_save' | 'payout.alert_resend' | 'payout.mark_paid' | 'payout.glosa_decide' | 'payout.glosa_clear' | 'payout.statement_export' | 'payout.statement_send'
  | 'plan.settle' | 'plan.clear' | 'plan.batch_create' | 'plan.batch_delete' | 'plan.batch_export'
  | 'balance.settle_credit' | 'balance.issue_pix' | 'balance.resolve_review'
  | 'pix.manual_delivery_confirm' | 'pix.manual_delivery_cancel' | 'pix.send_whatsapp'
  | 'ofx.account_create' | 'ofx.account_toggle' | 'ofx.import' | 'ofx.confirm' | 'ofx.partial' | 'ofx.unlink'
  | 'review.credit' | 'refund.record' | 'receipt.extract'
  | 'delinquency.export' | 'statement.view' | 'statement.export' | 'statement.send'
  | 'expense.create' | 'expense.pay' | 'expense.reopen' | 'expense.delete' | 'dmed.view' | 'dmed.export'
  | 'package.sell' | 'package.confirm' | 'package.cancel' | 'package.send_whatsapp' | 'package.catalog_save';

/** Shown when the log cannot be written and the action was therefore not done. */
export const FINANCIAL_AUDIT_FAILED = 'Não foi possível registrar a auditoria. Nada foi alterado.';

/**
 * For actions that change money (a charge, a credit, a refund, a payout, a rule): the log is written FIRST and the
 * action only runs if it was written, so there is never a money change without its record. Throws
 * FINANCIAL_AUDIT_FAILED otherwise. The row says who was allowed to do what and when; an action that then fails
 * its own checks leaves a record of the attempt, never the other way around.
 */
export async function requireFinancialAudit(
  context: { organizationId: string; userId: string },
  action: FinancialAuditAction,
  reference?: string | null,
): Promise<void> {
  let failed = false;
  try {
    const { error } = await createAdminClient().from('audit_logs').insert(auditRow(context, action, reference));
    failed = Boolean(error);
  } catch {
    failed = true;
  }
  if (failed) throw new Error(FINANCIAL_AUDIT_FAILED);
}

/** Same as `requireFinancialAudit`, as a result for actions that answer with `{ success: false, error }`. */
export async function financialAuditBlock(
  context: { organizationId: string; userId: string },
  action: FinancialAuditAction,
  reference?: string | null,
): Promise<{ success: false; error: string } | null> {
  try {
    await requireFinancialAudit(context, action, reference);
    return null;
  } catch {
    return { success: false, error: FINANCIAL_AUDIT_FAILED };
  }
}

const auditRow = (context: { organizationId: string; userId: string }, action: FinancialAuditAction, reference?: string | null) => ({
  user_name: context.userId,
  organization_id: context.organizationId,
  action: 'finance.' + action,
  details: reference ? `ref ${reference.slice(0, 64)}` : 'financial action recorded',
  category: 'financial',
});

/**
 * Best effort, after the action succeeded: for sending a message, reading a file or registering an account, where
 * a log failure must not make the screen report a failed action. The money change, when there is one, holds its
 * own actor in its rows.
 * `reference` is an id of the thing touched, never personal data.
 */
export async function recordFinancialAudit(
  context: { organizationId: string; userId: string },
  action: FinancialAuditAction,
  reference?: string | null,
): Promise<void> {
  try {
    const { error } = await createAdminClient().from('audit_logs').insert(auditRow(context, action, reference));
    if (error) console.error('financial audit failed', action);
  } catch {
    console.error('financial audit failed', action);
  }
}
