import React from 'react';
import { createRoot } from 'react-dom/client';
import '../../../src/app/globals.css';
import { MfaCard } from '@/components/settings/MfaCard';
import { MfaStep } from '@/components/auth/MfaStep';

const params = new URLSearchParams(location.search);
if (params.get('theme') === 'dark') document.documentElement.classList.add('dark');
const view = params.get('view') ?? 'card';
const qr = 'data:image/svg+xml;utf8,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="192" height="192"><rect width="192" height="192" fill="white"/><rect x="16" y="16" width="64" height="64" fill="black"/></svg>');
const codes = ['AB2CD-3EF4G', 'HJ5KL-6MN7P', 'QR8ST-9UV2W', 'XY3ZA-4BC5D', 'EF6GH-7JK8L', 'MN9PQ-2RS3T', 'UV4WX-5YZ6A', 'BC7DE-8FG9H'];

createRoot(document.getElementById('root')!).render(
    <div className="p-4 max-w-xl mx-auto">
        {view === 'card' && <MfaCard />}
        {view === 'verify' && <MfaStep mode="verify" onSubmit={async (code) => (code === '123456' ? undefined : { error: 'Código incorreto. Confira o aplicativo e tente de novo.' })} onCancel={() => undefined} onDone={() => undefined} />}
        {view === 'enroll' && <MfaStep mode="enroll" qr={qr} secret="JBSWY3DPEHPK3PXP" onSubmit={async (code) => (code === '123456' ? { recoveryCodes: codes } : { error: 'Código incorreto. Confira o aplicativo e tente de novo.' })} onCancel={() => undefined} onDone={() => undefined} />}
    </div>,
);
