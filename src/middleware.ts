import { NextResponse } from 'next/server'
import type { NextRequest } from 'next/server'
import { getIronSession } from 'iron-session'
import { sessionOptions, SessionData } from '@/lib/session'
import { isPublicRoute } from '@/lib/public-routes'
import { buildCsp, isEmbeddablePath, newNonce } from '@/config/csp'

export async function middleware(request: NextRequest) {
    // A new nonce per request: the framework reads it from the policy in the request headers and puts it on its own scripts.
    const nonce = newNonce()
    const csp = buildCsp({ nonce, embeddable: isEmbeddablePath(request.nextUrl.pathname), development: process.env.NODE_ENV === 'development', scriptRule: process.env.CRM_CSP_SCRIPT_RULE !== 'off' })
    const withPolicy = (headers: Headers) => {
        headers.set('x-nonce', nonce)
        headers.set('Content-Security-Policy', csp)
        return headers
    }
    const answer = (init?: { request: { headers: Headers } }) => {
        const next = NextResponse.next(init ?? { request: { headers: withPolicy(new Headers(request.headers)) } })
        next.headers.set('Content-Security-Policy', csp)
        return next
    }

    const response = answer()

    const session = await getIronSession<SessionData>(
        request,
        response,
        sessionOptions
    )

    const { pathname } = request.nextUrl

    // Allow only the public routes intentionally exposed by the app.
    if (isPublicRoute(pathname)) {
        return response;
    }

    // Protect routes
    if (!session.isLoggedIn || !session.userId) {
        if (pathname.startsWith('/api/')) {
            return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
        }
        const url = request.nextUrl.clone()
        url.pathname = '/login'
        return NextResponse.redirect(url)
    }

    // Build new request headers forwarding auth context
    const requestHeaders = new Headers(request.headers)

    // Inject userId for BFF security layer
    requestHeaders.set('X-User-Id', session.userId)

    // The dashboard layout reads the path to keep a therapist on "Minha agenda".
    // Display routing only: the server actions enforce the same rule.
    requestHeaders.set('X-Crm-Pathname', pathname)

    // Inject the Supabase JWT from cookie so Server Actions can build an authenticated client
    const accessToken = request.cookies.get('crm_access_token')?.value
    if (accessToken) {
        requestHeaders.set('X-Supabase-Token', accessToken)
    }

    return answer({ request: { headers: withPolicy(requestHeaders) } })
}

export const config = {
    matcher: [
        '/((?!_next/static|_next/image|favicon.ico|.*\.(?:svg|png|jpg|jpeg|gif|webp)$).*)',
    ],
}
