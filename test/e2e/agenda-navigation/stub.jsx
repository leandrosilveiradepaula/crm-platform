// A navigation test must never invoke backend writes or external integrations.
const forbidden = () => { throw new Error('Synthetic agenda fixture forbids actions'); };
export const endWeeklySeries = forbidden;
export const getAttendanceCharge = forbidden;
export const markAppointmentAttendance = forbidden;
export const markAppointmentPaid = forbidden;
export const previewEndWeeklySeries = forbidden;
export const removeWaitlistEntry = forbidden;
export const announceRebuild = forbidden;
export const SchedulingSheet = () => null;
export const AgendaClosedTimes = () => null;
export const AppointmentPriceEditor = () => null;
export const BillingReviewLink = () => null;
export const UndoAttendanceDialog = () => null;
export const usePermissions = () => ({ can: () => false });
export const useRouter = () => ({ refresh: forbidden, push: forbidden });
export const usePathname = () => '/agenda';
export const useSearchParams = () => new URLSearchParams();
