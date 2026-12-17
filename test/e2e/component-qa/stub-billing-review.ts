// No authenticated session or payment write in component-only QA.
export const usePermissions = () => ({ can: () => false });
export async function markAppointmentPaid() { throw new Error('No payment writes in component QA'); }
