import { NextRequest, NextResponse } from 'next/server';
import { createAdminClient } from '@/lib/supabase/admin';
import { sanitizeVocabularySettings } from '@/config/vocabulary';

export async function GET(
    request: NextRequest,
    { params }: { params: Promise<{ token: string }> }
) {
    try {
        const supabase = createAdminClient();
        const { token } = await params;

        if (!token) {
            return NextResponse.json(
                { error: 'Token não fornecido' },
                { status: 400 }
            );
        }

        // Call RPC function to get proposal by public token
        const { data, error } = await supabase
            .rpc('get_proposal_by_public_token', { token_input: token });

        if (error) {
            console.error('[PublicProposalRoute] public proposal fetch failed');
            return NextResponse.json(
                { error: 'Erro ao buscar proposta' },
                { status: 500 }
            );
        }

        if (!data) {
            return NextResponse.json(
                { error: 'Proposta não encontrada ou não disponível' },
                { status: 404 }
            );
        }

        // Map snake_case to camelCase for frontend
        const mappedData = {
            ...data,
            dealId: data.deal_id,
            accountId: data.account_id || data.customer_id,
            createdAt: data.created_at,
            updatedAt: data.updated_at,
            validUntil: data.valid_until,
            sentAt: data.sent_at,
            viewedAt: data.viewed_at,
            signedAt: data.signed_at,
            createdBy: data.created_by,
            dealTitle: data.deal_title, // If joined
            content: data.content_json ?? data.content, // Current editor format, then legacy format
            products: data.products_json ?? data.products,
        };

        // Business vocabulary of the proposal's organization: display labels
        // only, the same ones the document already shows to the recipient.
        let vocabularySettings: unknown = null;
        if (typeof data.organization_id === 'string' && data.organization_id) {
            const { data: setting } = await supabase
                .from('app_settings')
                .select('value')
                .eq('organization_id', data.organization_id)
                .eq('key', 'vocabulary')
                .maybeSingle();
            vocabularySettings = setting?.value ?? null;
        }

        return NextResponse.json({ ...mappedData, vocabulary: sanitizeVocabularySettings(vocabularySettings) });
    } catch {
        console.error('[PublicProposalRoute] public proposal fetch failed');
        return NextResponse.json(
            { error: 'Erro interno do servidor' },
            { status: 500 }
        );
    }
}
