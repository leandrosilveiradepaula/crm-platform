import { getIronSession } from "iron-session";
import { cookies } from "next/headers";

export interface SessionData {
    userId?: string;
    organizationId?: string;
    /** When this sign-in was made (ms). A password reset ends every sign-in made before it. */
    issuedAt?: number;
    isLoggedIn: boolean;
}

export const defaultSession: SessionData = {
    isLoggedIn: false,
};

/** How long a sign-in lasts. */
export const SESSION_TTL_SECONDS = 12 * 60 * 60;

// SESSION_SECRET deve ter 32+ caracteres e estar em variavel de ambiente
export const sessionOptions = {
    password: process.env.SESSION_SECRET as string,
    cookieName: "crm_iron_session",
    // Health data: a session ends after 12 hours (the iron-session default is 14 days).
    ttl: SESSION_TTL_SECONDS,
    cookieOptions: {
        secure: process.env.NODE_ENV === "production",
        httpOnly: true,
        sameSite: "lax" as const,
    },
};

export async function getSession() {
    const cookieStore = await cookies();
    const session = await getIronSession<SessionData>(cookieStore, sessionOptions);

    if (!session.isLoggedIn) {
        session.isLoggedIn = defaultSession.isLoggedIn;
    }

    return session;
}
