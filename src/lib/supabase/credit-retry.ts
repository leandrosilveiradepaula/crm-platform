const RETRY_DELAYS_MS = [40, 100];

/**
 * Appointment changes lock the row before reaching credit triggers; when an
 * organization-wide credit/billing operation already holds the advisory lock,
 * the trigger aborts with PATIENT_CREDIT_RETRY so the caller can retry safely.
 */
export async function retryOnCreditLock<T extends { error: { message?: string } | null }>(
    run: () => PromiseLike<T>,
): Promise<T> {
    let result = await run();
    for (const delay of RETRY_DELAYS_MS) {
        if (!result.error?.message?.includes('PATIENT_CREDIT_RETRY')) return result;
        await new Promise((resolve) => setTimeout(resolve, delay));
        result = await run();
    }
    return result;
}
