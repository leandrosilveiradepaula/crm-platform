'use client';

import { useState } from 'react';
import { AlarmClock, Loader2, Save } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Label } from '@/components/ui/label';
import { ThemeSelect } from '@/components/ui/theme/ThemeComponents';
import { saveInboxSla } from '@/app/(dashboard)/settings/inbox-actions';
import { DEFAULT_INBOX_SLA_MINUTES, INBOX_SLA_OPTIONS, formatWaiting, type InboxSlaSettings as Sla } from '@/config/service-inbox';

/** Settings → Canais: how long a contact may wait for the team before the conversation is late. */
export function InboxSlaSettings({ initial, canManage }: { initial: Sla | null; canManage: boolean }) {
    const [minutes, setMinutes] = useState(initial?.responseMinutes ?? DEFAULT_INBOX_SLA_MINUTES);
    const [saving, setSaving] = useState(false);
    if (!canManage) return null;

    const save = async () => {
        setSaving(true);
        const result = await saveInboxSla({ responseMinutes: minutes });
        setSaving(false);
        if (result.success) toast.success('Prazo salvo.');
        else toast.error(result.error);
    };

    return (
        <section aria-labelledby="inbox-sla-title" data-qa-region="inbox-sla" className="space-y-4 rounded-[var(--radius-panel)] border border-border bg-surface-raised p-4">
            <div className="flex items-start gap-3">
                <span aria-hidden="true" className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary"><AlarmClock className="h-4 w-4" /></span>
                <div className="min-w-0">
                    <h4 id="inbox-sla-title" className="ds-type-body font-semibold text-foreground">Prazo de resposta da equipe</h4>
                    <p className="text-metadata-ui text-muted-foreground">
                        Quando a conversa está com a equipe e o contato espera mais que isso, ela aparece como atrasada na central, com um aviso no topo da lista.
                    </p>
                </div>
            </div>
            <div className="flex flex-wrap items-end gap-3">
                <div className="w-48 space-y-1">
                    <Label htmlFor="inbox-sla-minutes" className="text-muted-foreground text-metadata-ui font-semibold tracking-normal">Responder em até</Label>
                    <ThemeSelect id="inbox-sla-minutes" value={String(minutes)} onChange={(event) => setMinutes(Number(event.target.value))} className="h-10 w-full">
                        {INBOX_SLA_OPTIONS.map((value) => <option key={value} value={value}>{formatWaiting(value)}</option>)}
                    </ThemeSelect>
                </div>
                <Button type="button" onClick={save} disabled={saving}>
                    {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Salvar prazo
                </Button>
            </div>
        </section>
    );
}
