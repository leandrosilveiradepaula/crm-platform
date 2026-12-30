import { NextRequest, NextResponse } from 'next/server';
import { requireSessionContext } from '@/lib/auth-server';
import { createAdminClient } from '@/lib/supabase/admin';
import { findExistingSenderEmails } from '@/lib/email-sync-tenant';
import { GoogleGenerativeAI } from '@google/generative-ai';
import { CONFIG } from '@/lib/config';
import { refreshMicrosoftToken } from '@/lib/microsoft-auth';
import { SubscriptionService } from '@/services/SubscriptionService';

// Delay helper to throttle Gemini API calls and avoid rate limits
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

type GraphMessage = {
    id: string;
    sender: {
        emailAddress: {
            name: string;
            address: string;
        };
    };
    subject: string;
    bodyPreview: string;
    body?: {
        content?: string;
    };
    receivedDateTime: string;
    isRead: boolean;
    categories?: string[];
};

type EmailMessage = {
    id: string;
    sender: {
        name: string;
        email: string;
        avatar: string;
    };
    subject: string;
    preview: string;
    body: string;
    date: string;
    read: boolean;
    labels: string[];
    folder: string;
};

// Direct Gemini SDK call — avoids internal HTTP fetch that gets blocked by middleware auth check
async function parseSignatureWithGemini(emailBody: string): Promise<Record<string, unknown> | null> {
    const apiKey = process.env.GEMINI_API_KEY;
    if (!apiKey) {
        console.warn('[EmailSyncRoute] signature parsing skipped');
        return null;
    }

    const genAI = new GoogleGenerativeAI(apiKey);
    const model = genAI.getGenerativeModel({ model: 'gemini-2.0-flash' });

    const prompt = `Analise o texto fornecido (pode ser uma assinatura simples ou o corpo de um e-mail inteiro).
Se for um e-mail longo, role até o final/assinatura do remetente e concentre-se *exclusivamente* em extrair os dados profissionais de contato dessa pessoa que enviou o email.
Extraia os dados em formato JSON estrito, sem markdown.

Campos requeridos (retorne null se não encontrar):
- name (Nome completo da pessoa assinando)
- email (E-mail da pessoa)
- mobile_phone (Celular - Formato Livre, de preferência mantenha o DDI/DDD)
- landline_phone (Telefone Fixo)
- whatsapp (Se aplicável)
- role (Cargo / Título)
- company (Empresa / Organização)
- address (Endereço físico)
- linkedin (URL do LinkedIn se houver)
- website (Site da empresa)

Texto da assinatura ou e-mail:
"""
${emailBody}
"""

Retorne SOMENTE o JSON, sem markdown, sem código, sem texto adicional.`;

    const result = await model.generateContent(prompt);
    const text = result.response.text();
    const jsonString = text.replace(/```json\n?|\n?```/g, '').trim();
    const parsed = JSON.parse(jsonString);

    // Gemini sometimes returns an array when the email has multiple signatures (thread).
    // Normalize: if array, return the first element (the most recent/relevant signer).
    if (Array.isArray(parsed)) {
        return parsed.length > 0 ? parsed[0] as Record<string, unknown> : null;
    }

    return parsed as Record<string, unknown>;
}

export async function GET(request: NextRequest) {
    // 1. Auth guard (iron-session)
    let organizationId: string;
    try {
        const ctx = await requireSessionContext();
        organizationId = ctx.organizationId;
    } catch {
        return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }

    // 2. Get provider token from cookie (set during OAuth callback)
    const providerToken = request.cookies.get('crm_provider_token')?.value;

    if (!providerToken) {
        return NextResponse.json({ error: 'Not authenticated or missing provider token. Please sign in with Office 365.' }, { status: 401 });
    }

    try {

        // Fetch emails from Microsoft Graph API (Requesting full body for signature extraction)
        const fetchUrl = `${CONFIG.API.MS_GRAPH}/me/messages?$top=20&$select=sender,subject,bodyPreview,body,receivedDateTime,isRead,categories&$orderby=receivedDateTime DESC`;
        
        let response = await fetch(fetchUrl, {
            headers: {
                'Authorization': `Bearer ${providerToken}`,
                'Content-Type': 'application/json'
            }
        });

        let newTokens = null;

        // Auto-refresh if token is expired (401)
        if (response.status === 401) {
            const refreshToken = request.cookies.get('crm_refresh_token')?.value;
            if (refreshToken) {
                console.info('[EmailSyncRoute] token refresh started');
                try {
                    newTokens = await refreshMicrosoftToken(refreshToken);
                    // Retry with new token
                    response = await fetch(fetchUrl, {
                        headers: {
                            'Authorization': `Bearer ${newTokens.accessToken}`,
                            'Content-Type': 'application/json'
                        }
                    });
                } catch {
                    console.error('[EmailSyncRoute] token refresh failed');
                    return NextResponse.json({ error: 'Session expired. Please reconnect your Office 365 account.' }, { status: 401 });
                }
            } else {
                return NextResponse.json({ error: 'Sessão da Microsoft expirada. Conecte sua conta novamente.' }, { status: 401 });
            }
        }

        if (!response.ok) {
            console.error('[EmailSyncRoute] graph sync failed');
            throw new Error('Microsoft Graph sync failed');
        }

        const data = await response.json();
        const emails: EmailMessage[] = data.value.map((msg: GraphMessage) => ({
            id: msg.id,
            sender: {
                name: msg.sender.emailAddress.name,
                email: msg.sender.emailAddress.address,
                avatar: '' // Graph API requires extra call for photo, skipping for now
            },
            subject: msg.subject,
            preview: msg.bodyPreview,
            body: msg.body?.content || '',
            date: msg.receivedDateTime,
            read: msg.isRead,
            labels: msg.categories || [],
            folder: 'inbox' // Simplified for now
        }));

        // --- INÍCIO DA AUTOMAÇÃO DE CADASTRO DE CONTATOS (FIRE-AND-FORGET) ---
        // Não prendemos o await aqui para não travar o carregamento da lista de e-mails no frontend.
        const orgId = organizationId;

        if (orgId && emails.length > 0) {
            // 1. Isolar remetentes únicos
            const uniqueSenders = Array.from(new Set(emails.map((e) => e.sender.email).filter(Boolean)));

            if (uniqueSenders.length > 0) {
                // Dispara logica em background
                Promise.resolve().then(async () => {
                    try {
                        const bgSupabase = createAdminClient();

                        // Read only sender identities belonging to the signed-in
                        // user's organization. The admin client bypasses RLS.
                        // If either lookup fails, abort before paid AI or writes.
                        const existingEmails = await findExistingSenderEmails(
                            orgId, uniqueSenders
                        );

                        // 3. Filtrar os emails que pertencem a Pessoas Não Cadastradas
                        const unknownEmails = emails.filter((e) => !existingEmails.has(e.sender.email.toLowerCase()));

                        // Mapa para não processar a mesma pessoa duas vezes se ela mandou 3 emails seguidos
                        const processedUnknowns = new Set();

                        for (const email of unknownEmails) {
                            if (processedUnknowns.has(email.sender.email)) continue;
                            processedUnknowns.add(email.sender.email);

                            if (!email.body || email.body.length < 20) {
                                continue; // Evita emails vazios
                            }

                            // 4. Chama o SDK do Gemini DIRETAMENTE (sem fetch interno)
                            // Fetch interno seria bloqueado pelo middleware de auth do Next.js

                            // Each signature read spends the platform's AI key: it counts against the plan's monthly AI limit.
                            // At the limit the rest of this sync skips the reading (the e-mails themselves still sync).
                            if (await SubscriptionService.refuse(orgId, 'ai_calls')) break;

                            // Delay entre chamadas para evitar rate limit
                            await sleep(1500);

                            try {
                                const contactData = await parseSignatureWithGemini(email.body);

                                // Dados suficientes = qualquer campo com informação util além do email do remetente
                                const hasSufficientData = contactData && (
                                    contactData.name ||
                                    contactData.mobile_phone ||
                                    contactData.landline_phone ||
                                    contactData.role ||
                                    contactData.company ||
                                    contactData.email
                                );

                                if (hasSufficientData) {
                                    // 5. Inserir Silenciosamente a Sugestão do Novo Contato no Inbox de Revisão
                                    const newSuggestion = {
                                        organization_id: orgId,
                                        name: contactData.name || email.sender.name,
                                        email: contactData.email || email.sender.email,
                                        phone: contactData.mobile_phone || contactData.whatsapp || contactData.landline_phone || null,
                                        role: contactData.role || null,
                                        company_name: contactData.company || null,
                                        status: 'pending'
                                    };

                                    const { error: insertError } = await bgSupabase
                                        .from('contact_suggestions')
                                        .upsert([newSuggestion], { onConflict: 'organization_id, email', ignoreDuplicates: true });
                                    if (insertError) {
                                        console.error('[EmailSyncRoute] contact suggestion insert failed');
                                    }
                                    continue; // Extraiu com IA, vai pro próximo
                                }
                            } catch {
                                console.error('[EmailSyncRoute] signature parsing failed');
                            }

                            // 6. FALLBACK: Se falhou a IA ou ela retornou vazio, insere o basico que temos
                            const fallbackSuggestion = {
                                organization_id: orgId,
                                name: email.sender.name,
                                email: email.sender.email,
                                status: 'pending'
                            };

                            const { error: fallbackError } = await bgSupabase
                                .from('contact_suggestions')
                                .upsert([fallbackSuggestion], { onConflict: 'organization_id, email', ignoreDuplicates: true });
                            if (fallbackError) {
                                console.error('[EmailSyncRoute] fallback contact suggestion insert failed');
                            }
                        }

                    } catch {
                        console.error('[EmailSyncRoute] background signature extraction failed');
                    }
                });
            }
        }
        // --- FIM DA AUTOMAÇÃO ---

        // Limpar body enorme antes de mandar pro front-end pra economizar RAM do navegador
        const frontEndEmails = emails.map((e) => {
            const rest: Partial<EmailMessage> = { ...e };
            delete rest.body;
            return rest;
        });

        const finalResponse = NextResponse.json({ emails: frontEndEmails });

        // Update cookies if we got new tokens
        if (newTokens) {
            finalResponse.cookies.set('crm_provider_token', newTokens.accessToken, {
                path: '/',
                maxAge: 3600,
                httpOnly: true,
                secure: true,
                sameSite: 'lax',
            });
            if (newTokens.refreshToken) {
                finalResponse.cookies.set('crm_refresh_token', newTokens.refreshToken, {
                    path: '/',
                    maxAge: 60 * 60 * 24 * 30,
                    httpOnly: true,
                    secure: true,
                    sameSite: 'lax',
                });
            }
        }

        return finalResponse;

    } catch {
        console.error('[EmailSyncRoute] email sync failed');
        return NextResponse.json({ error: 'Não foi possível sincronizar os emails.' }, { status: 500 });
    }
}
