// No authenticated session or payment write in component-only QA.
export const usePermissions = () => ({ can: () => false });
