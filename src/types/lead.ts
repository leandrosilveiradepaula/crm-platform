export interface Lead {
    id: string;
    organization_id: string;
    company: string;
    contact_name: string;
    email: string;
    phone: string;
    /** Column of the organization's lead funnel (see config/lead-funnel). */
    status: string;
    /** Where the lead came from, e.g. a campaign or channel. */
    source?: string | null;
    origin?: string | null;
    mobile_phone?: string | null;
    notes?: string | null;
    /** Reason the lead left the funnel (lost column). */
    lost_reason?: string | null;
    interest?: string;
    cnpj?: string;
    ie?: string;
    zip?: string;
    street?: string;
    number?: string;
    complement?: string;
    neighborhood?: string;
    city?: string;
    state?: string;
    owner?: string;
    created_at: string;
    updated_at: string;
}
