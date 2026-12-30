import type { Metadata } from 'next';
import Link from 'next/link';
import { PLATFORM_PRODUCT } from '@/config/brand';
import { RESET_MESSAGES } from '@/config/password-reset';
import { PasswordResetService } from '@/services/PasswordResetService';
import { ResetPasswordForm } from './ResetPasswordForm';

export const metadata: Metadata = {
    title: 'Nova senha',
    robots: { index: false, follow: false },
};
export const dynamic = 'force-dynamic';

export default async function ResetPasswordPage({ params }: { params: Promise<{ token: string }> }) {
    const { token } = await params;
    const usable = await PasswordResetService.isUsable(token).catch(() => false);
    return (
        <main className="min-h-screen bg-background flex flex-col items-center justify-center p-4">
            <div className="mb-10 text-metric-ui font-black text-foreground tracking-tighter">
                {PLATFORM_PRODUCT.wordmark.lead}<span className="text-primary">{PLATFORM_PRODUCT.wordmark.accent}</span>
            </div>
            <section className="w-full max-w-md rounded-[var(--radius-panel)] border border-border bg-card p-6 shadow-card-ui space-y-4">
                <h1 className="text-page-title font-black tracking-tight text-foreground">Escolha uma nova senha</h1>
                {usable ? (
                    <ResetPasswordForm token={token} />
                ) : (
                    <>
                        <p role="alert" className="text-body-ui text-muted-foreground">{RESET_MESSAGES.invalidLink}</p>
                        <Link href="/login" className="inline-block text-body-ui font-bold text-primary underline-offset-2 hover:underline">Ir para a entrada</Link>
                    </>
                )}
            </section>
        </main>
    );
}
