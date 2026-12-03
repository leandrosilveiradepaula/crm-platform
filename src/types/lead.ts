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
    /** Campaign attribution (UTM). */
    utm_source?: string | null;
    utm_medium?: string | null;
    utm_campaign?: string | null;
    utm_content?: string | null;
    /** Organization unit that serves the lead. */
    unit?: string | null;
    /** How the patient pays (Configurações → Pagamento). */
    payment_method?: string | null;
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
    /** Legacy free-text owner; shown only when owner_id is empty. */
    owner?: string;
    /** Member of the organization responsible for the lead. */
    owner_id?: string | null;
    /** How warm the contact is (see config/lead-tags). */
    temperature?: 'hot' | 'warm' | 'cold' | null;
    /** Short labels of the team (see config/lead-tags). */
    tags?: string[] | null;
    /** Expected value (e.g. monthly sessions). */
    value?: number | null;
    created_at: string;
    updated_at: string;
}

/** A task attached to a lead (stored in `activities` with `lead_id`). */
export interface LeadTask {
    id: string;
    title: string;
    status: 'pending' | 'in_progress' | 'completed' | 'cancelled';
    dueDate?: string | null;
    createdAt: string;
}
