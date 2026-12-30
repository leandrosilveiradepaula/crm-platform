import React, { useState } from 'react';
import { Eye, EyeOff, KeyRound } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { MfaCard } from '@/components/settings/MfaCard';
import { changeOwnPassword } from '@/app/(dashboard)/settings/password-actions';

/**
 * "Segurança": the person's own password and the two-step sign-in (a real
 * authenticator-app check; the old placeholder switch and device list are gone).
 */
export const SecurityTab = () => {
    const [showPassword, setShowPassword] = useState(false);
    const [passwords, setPasswords] = useState({ current: '', new: '', confirm: '' });
    const [saving, setSaving] = useState(false);
    const mismatch = passwords.confirm.length > 0 && passwords.new !== passwords.confirm;

    const handleSavePassword = async (e: React.FormEvent) => {
        e.preventDefault();
        if (passwords.new !== passwords.confirm) { toast.error('A confirmação não é igual à nova senha.'); return; }
        setSaving(true);
        try {
            const result = await changeOwnPassword(passwords.current, passwords.new);
            if (!result.success) { toast.error(result.error); return; }
            toast.success('Senha trocada. Use a nova senha na próxima vez que entrar.');
            setPasswords({ current: '', new: '', confirm: '' });
        } catch {
            toast.error('Não foi possível trocar a senha agora.');
        } finally {
            setSaving(false);
        }
    };

    const type = showPassword ? 'text' : 'password';
    return (
        <div className="space-y-6">
        <section className="rounded-[var(--radius-panel)] border border-border bg-card p-6" aria-labelledby="security-password-title">
            <div className="mb-6 flex gap-4">
                <div className="h-fit rounded-[var(--radius-panel)] bg-primary/10 p-3"><KeyRound className="h-5 w-5 text-primary" aria-hidden="true" /></div>
                <div>
                    <h3 id="security-password-title" className="ds-type-section-title text-foreground">Trocar minha senha</h3>
                    <p className="mt-1 ds-type-body text-muted-foreground">Vale só para a sua conta. Mínimo de 8 caracteres.</p>
                </div>
            </div>

            <form onSubmit={(e) => void handleSavePassword(e)} className="max-w-xl space-y-4">
                <div className="space-y-1.5">
                    <label htmlFor="password-current" className="ds-type-label font-semibold text-foreground">Senha atual</label>
                    <Input id="password-current" type={type} autoComplete="current-password" required value={passwords.current}
                        onChange={(e) => setPasswords({ ...passwords, current: e.target.value })} />
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                    <div className="space-y-1.5">
                        <label htmlFor="password-new" className="ds-type-label font-semibold text-foreground">Nova senha</label>
                        <Input id="password-new" type={type} autoComplete="new-password" required minLength={8} value={passwords.new}
                            onChange={(e) => setPasswords({ ...passwords, new: e.target.value })} />
                    </div>
                    <div className="space-y-1.5">
                        <label htmlFor="password-confirm" className="ds-type-label font-semibold text-foreground">Repita a nova senha</label>
                        <Input id="password-confirm" type={type} autoComplete="new-password" required value={passwords.confirm} aria-invalid={mismatch || undefined}
                            aria-describedby={mismatch ? 'password-mismatch' : undefined}
                            onChange={(e) => setPasswords({ ...passwords, confirm: e.target.value })} />
                        {mismatch && <p id="password-mismatch" className="ds-type-label text-destructive-readable">Não é igual à nova senha.</p>}
                    </div>
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
                    <Button type="button" variant="ghost" size="sm" onClick={() => setShowPassword(!showPassword)}>
                        {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                        {showPassword ? 'Esconder senhas' : 'Mostrar senhas'}
                    </Button>
                    <Button type="submit" disabled={saving || mismatch}>{saving ? 'Trocando…' : 'Trocar senha'}</Button>
                </div>
            </form>
        </section>
        <MfaCard />
        </div>
    );
};
