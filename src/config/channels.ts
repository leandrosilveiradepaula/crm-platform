/** Channel connections (WhatsApp) as the settings screen sees them. */

/** What the settings screen may see: never a secret, only whether it is saved. */
export interface ChannelView {
    externalId: string | null;
    displayName: string | null;
    hasAppSecret: boolean;
    hasAccessToken: boolean;
    tokenHint: string | null;
    /** The webhook verify token is pasted into the provider's panel, so it is shown. */
    verifyToken: string | null;
    enabled: boolean;
    encryptionReady: boolean;
    lastEventAt: string | null;
    lastTest: { at: string; ok: boolean; message: string } | null;
}

