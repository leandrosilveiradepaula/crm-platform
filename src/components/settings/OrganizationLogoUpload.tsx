'use client';

import { useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Building2, Loader2, Trash2, Upload } from 'lucide-react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { saveOrganizationLogo } from '@/app/(dashboard)/settings/actions';
import { LOGO_MAX_BYTES, type LogoTone } from '@/config/brand';

const ACCEPTED = ['image/png', 'image/jpeg', 'image/webp'];

const readAsDataUrl = (file: File) => new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
});

/**
 * Light or dark, from the average luminance of the visible pixels, so a light
 * logo sits straight on the dark menu and a dark one gets a white plate.
 */
async function detectTone(dataUrl: string): Promise<LogoTone> {
    try {
        const image = new Image();
        image.src = dataUrl;
        await image.decode();
        const scale = Math.min(1, 96 / Math.max(image.naturalWidth, image.naturalHeight, 1));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(image.naturalWidth * scale));
        canvas.height = Math.max(1, Math.round(image.naturalHeight * scale));
        const context = canvas.getContext('2d');
        if (!context) return 'dark';
        context.drawImage(image, 0, 0, canvas.width, canvas.height);
        const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
        let total = 0;
        let weight = 0;
        for (let index = 0; index < data.length; index += 4) {
            const alpha = data[index + 3] / 255;
            if (alpha < 0.5) continue;
            total += (0.2126 * data[index] + 0.7152 * data[index + 1] + 0.0722 * data[index + 2]) * alpha;
            weight += alpha;
        }
        // A logo with no transparent area keeps its own background: use the plate.
        const opaqueShare = weight / (data.length / 4);
        if (!weight || opaqueShare > 0.9) return 'dark';
        return total / weight >= 150 ? 'light' : 'dark';
    } catch {
        return 'dark';
    }
}

export function OrganizationLogoUpload({ initialUrl, initialTone, onChange }: { initialUrl: string | null; initialTone?: LogoTone | null; onChange?: (url: string | null) => void }) {
    const router = useRouter();
    const input = useRef<HTMLInputElement>(null);
    const [url, setUrl] = useState<string | null>(initialUrl);
    const [tone, setTone] = useState<LogoTone>(initialTone === 'light' ? 'light' : 'dark');
    const [busy, setBusy] = useState(false);
    const limitKb = Math.round(LOGO_MAX_BYTES / 1024);

    const apply = async (dataUrl: string | null, tone: LogoTone | null) => {
        setBusy(true);
        const result = await saveOrganizationLogo({ dataUrl, tone });
        setBusy(false);
        if (!result.success) {
            toast.error(result.error || 'Não foi possível salvar o logo.');
            return;
        }
        setUrl(dataUrl);
        if (tone) setTone(tone);
        onChange?.(dataUrl);
        toast.success(dataUrl ? 'Logo atualizado.' : 'Logo removido.');
        router.refresh();
    };

    const choose = async (file: File | undefined) => {
        if (input.current) input.current.value = '';
        if (!file) return;
        if (!ACCEPTED.includes(file.type) || file.size > LOGO_MAX_BYTES) {
            toast.error(`Use uma imagem PNG, JPEG ou WebP de até ${limitKb} KB.`);
            return;
        }
        const dataUrl = await readAsDataUrl(file);
        await apply(dataUrl, await detectTone(dataUrl));
    };

    return (
        <div className="flex items-center gap-6 rounded-[var(--radius-panel)] border-2 border-dashed border-border bg-muted/20 p-5">
            <div className="flex h-20 w-28 items-center justify-center overflow-hidden rounded-[var(--radius-panel)] border border-border bg-sidebar p-2">
                {url
                    ? <span className={`flex max-h-full max-w-full items-center justify-center ${tone === 'dark' ? 'rounded-[var(--radius-control)] bg-white px-2 py-1' : ''}`}>
                        <img src={url} alt="Logo atual da organização, como aparece no menu" className="max-h-14 max-w-full object-contain" />
                    </span>
                    : <Building2 aria-hidden="true" className="h-7 w-7 text-sidebar-foreground opacity-40" />}
            </div>
            <div className="space-y-2">
                <input ref={input} type="file" accept={ACCEPTED.join(',')} className="sr-only" tabIndex={-1} aria-hidden="true"
                    data-qa="organization-logo-input" onChange={(event) => void choose(event.target.files?.[0])} />
                <div className="flex flex-wrap gap-2">
                    <Button type="button" variant="outline" size="sm" disabled={busy} onClick={() => input.current?.click()}>
                        {busy ? <Loader2 aria-hidden="true" className="mr-2 h-4 w-4 animate-spin" /> : <Upload aria-hidden="true" className="mr-2 h-4 w-4" />}
                        {url ? 'Trocar logo' : 'Enviar logo'}
                    </Button>
                    {url && (
                        <Button type="button" variant="ghost" size="sm" disabled={busy} onClick={() => void apply(null, null)}>
                            <Trash2 aria-hidden="true" className="mr-2 h-4 w-4" />Remover
                        </Button>
                    )}
                </div>
                <p className="text-metadata-ui font-medium text-muted-foreground">PNG, JPEG ou WebP. Máx. {limitKb} KB. Aparece no menu do CRM.</p>
            </div>
        </div>
    );
}
