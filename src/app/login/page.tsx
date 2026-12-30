'use client';

import { Suspense, useEffect } from 'react';
import { PLATFORM_PRODUCT } from '@/config/brand';
import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { login, signup, logout, getSessionData, completeMfaLogin, cancelMfaLogin } from './actions';
import { MfaStep } from '@/components/auth/MfaStep';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from '@/components/ui/card';
import { User, Mail, Lock, ArrowRight, Loader2, AlertCircle } from 'lucide-react';
import { useSearchParams } from 'next/navigation';

function LoginForm() {
    const searchParams = useSearchParams();
    const router = useRouter();

    const inviteToken = searchParams.get('invite_token');
    const sessionEnded = searchParams.get('encerrada') === '1';
    
    // Se tiver um token de convite, força a tela de registro
    const [isLogin, setIsLogin] = useState(!inviteToken);
    const [loading, setLoading] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [success, setSuccess] = useState<string | null>(null);
    const [checkingSession, setCheckingSession] = useState(true);
    // Set when the password was accepted and the second step is next.
    const [mfa, setMfa] = useState<{ mode: 'verify' | 'enroll'; qr?: string; secret?: string } | null>(null);

    useEffect(() => {
        async function checkSession() {
            try {
                const session = await getSessionData();
                
                if (session.isLoggedIn) {
                    if (inviteToken) {
                        // If it's a registration invite but user is logged in, force logout
                        await logout();
                        setCheckingSession(false);
                    } else {
                        // If it's a normal login but user is already logged in, go to dashboard
                        router.push('/dashboard');
                    }
                } else {
                    setCheckingSession(false);
                }
            } catch (err) {
                console.error('Session check failed:', err);
                setCheckingSession(false);
            }
        }
        checkSession();
    }, [inviteToken, router]);

    async function handleSubmit(formData: FormData) {
        setLoading(true);
        setError(null);
        setSuccess(null);

        try {
            if (isLogin) {
                const res = await login(formData);
                if (res && 'error' in res) setError(res.error);
                else if (res && 'mfa' in res) setMfa(res.mfa === 'enroll' ? { mode: 'enroll', qr: res.qr, secret: res.secret } : { mode: 'verify' });
            } else {
                const res = await signup(formData);
                if (res?.error) setError(res.error);
                if (res?.success) {
                    setSuccess(res.success);
                    setIsLogin(true); // Switch back to login
                }
            }
        } catch (err: any) {
            setError(err.message || 'Ocorreu um erro.');
        } finally {
            setLoading(false);
        }
    }

    if (checkingSession) {
        return (
            <div className="flex flex-col items-center justify-center p-8 space-y-4">
                <Loader2 className="h-8 w-8 animate-spin text-primary" />
                <p className="text-muted-foreground text-body-ui font-medium animate-pulse tracking-normal">Validando acesso...</p>
            </div>
        );
    }

    return (
        <Card className="w-full max-w-md bg-card border-border text-foreground relative z-10 shadow-card-ui animate-in fade-in zoom-in duration-300">
            <CardHeader className="text-center space-y-4 pt-8">
                <div className="h-16 w-16 bg-primary rounded-[var(--radius-panel)] flex items-center justify-center mx-auto shadow-card-ui shadow-primary/30">
                    <User className="h-8 w-8 text-primary-foreground" />
                </div>
                <div className="space-y-1">
                    <CardTitle className="text-page-title font-black tracking-tight">
                        {isLogin ? 'Bem-vindo de volta' : 'Criar nova conta'}
                    </CardTitle>
                    <CardDescription className="text-metadata-ui font-semibold text-muted-foreground tracking-normal">
                        {isLogin ? 'Entre com seu e-mail e senha' : 'Preencha seus dados para começar'}
                    </CardDescription>
                </div>
            </CardHeader>
            <CardContent>
                {mfa ? (
                    <MfaStep mode={mfa.mode} qr={mfa.qr} secret={mfa.secret}
                        onSubmit={completeMfaLogin}
                        onCancel={() => { void cancelMfaLogin(); setMfa(null); setError(null); }}
                        onDone={() => router.push('/')} />
                ) : (
                <form action={handleSubmit} className="space-y-4">
                    {sessionEnded && !error && !success && (
                        <div role="status" className="p-3 bg-muted/40 border border-border rounded-[var(--radius-panel)] text-foreground text-metadata-ui font-bold tracking-normal">
                            Seu acesso terminou. Entre de novo para continuar.
                        </div>
                    )}
                    {error && (
                        <div className="p-3 bg-destructive/10 border border-destructive/30 rounded-[var(--radius-panel)] flex items-center gap-3 text-destructive-readable text-metadata-ui font-black">
                            <AlertCircle className="h-4 w-4 flex-shrink-0" />
                            {error}
                        </div>
                    )}
                    {success && (
                        <div className="p-3 bg-success/10 border border-success/30 rounded-[var(--radius-panel)] flex items-center gap-3 text-success-readable text-metadata-ui font-black">
                            <AlertCircle className="h-4 w-4 flex-shrink-0" />
                            {success}
                        </div>
                    )}

                    {!isLogin && (
                        <>
                            <div className="space-y-2">
                                <Label className="text-muted-foreground text-metadata-ui font-black tracking-normal">Nome Completo</Label>
                                <div className="relative group">
                                    <User className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground group-focus-within:text-primary transition-colors" />
                                    <Input
                                        name="name"
                                        placeholder="Seu nome"
                                        className="pl-10 h-11 bg-muted/20 border-border text-foreground placeholder:text-muted-foreground focus-visible:ring-primary rounded-[var(--radius-panel)] font-bold"
                                        required
                                    />
                                </div>
                            </div>
                            <input type="hidden" name="invite_token" value={inviteToken || ''} />
                        </>
                    )}

                    {isLogin && (
                        <div className="space-y-2">
                            <Label className="text-muted-foreground text-metadata-ui font-black tracking-normal">E-mail</Label>
                            <div className="relative group">
                                <Mail className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground group-focus-within:text-primary transition-colors" />
                                <Input
                                    name="email"
                                    type="email"
                                    placeholder="seu@email.com"
                                    className="pl-10 h-11 bg-muted/20 border-border text-foreground placeholder:text-muted-foreground focus-visible:ring-primary rounded-[var(--radius-panel)] font-bold"
                                    required
                                />
                            </div>
                        </div>
                    )}

                    <div className="space-y-2">
                        <Label className="text-muted-foreground text-metadata-ui font-black tracking-normal">Senha</Label>
                        <div className="relative group">
                            <Lock className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground group-focus-within:text-primary transition-colors" />
                            <Input
                                name="password"
                                type="password"
                                placeholder="••••••••"
                                className="pl-10 h-11 bg-muted/20 border-border text-foreground placeholder:text-muted-foreground focus-visible:ring-primary rounded-[var(--radius-panel)] font-bold"
                                required
                                minLength={6}
                            />
                        </div>
                    </div>

                    <Button
                        size="lg"
                        className="w-full"
                        disabled={loading}
                    >
                        {loading ? <Loader2 className="h-5 w-5 animate-spin" /> : (
                            <>
                                {isLogin ? 'Entrar' : 'Criar Conta'}
                                <ArrowRight className="h-5 w-5 ml-2" />
                            </>
                        )}
                    </Button>
                </form>
                )}
            </CardContent>
            <CardFooter className="justify-center border-t border-border pt-6 flex-col space-y-4 pb-8">
                {inviteToken ? (
                    <button
                        type="button"
                        onClick={() => router.push('/login')}
                        className="text-metadata-ui text-muted-foreground hover:text-primary font-black tracking-normal transition-colors"
                    >
                        Já tem uma conta? Voltar para o Login
                    </button>
                ) : (
                    <>
                        <p className="text-metadata-ui text-muted-foreground font-medium tracking-wide cursor-default text-center">
                            Esqueceu a senha? Peça ao administrador da clínica um link de nova senha.
                        </p>
                        <p className="text-metadata-ui text-muted-foreground font-medium tracking-wide cursor-default">
                            O cadastro no sistema é feito exclusivamente por convite
                        </p>
                    </>
                )}
            </CardFooter>
        </Card>
    );
}

export default function LoginPage() {
    return (
        <div className="min-h-screen bg-background flex flex-col items-center justify-center p-4 relative overflow-hidden">
            {/* Logo area */}
            <div className="mb-12 relative z-10 flex flex-col items-center">
                <div className="text-metric-ui font-black text-foreground tracking-tighter flex items-center gap-2">
                    <div className="w-10 h-10 bg-primary rounded-[var(--radius-panel)]" />
                    {PLATFORM_PRODUCT.wordmark.lead}<span className="text-primary">{PLATFORM_PRODUCT.wordmark.accent}</span>
                </div>
            </div>

            <Suspense fallback={<div className="text-muted-foreground animate-pulse font-black text-metadata-ui tracking-normal">Carregando ambiente...</div>}>
                <LoginForm />
            </Suspense>

            <div className="relative z-10 mt-12 bg-background text-metadata-ui font-medium text-muted-foreground tracking-wide select-none">
                © {new Date().getFullYear()} {PLATFORM_PRODUCT.copyrightHolder} | Todos os direitos reservados
            </div>
        </div>
    );
}
