import React from 'react';
import { createRoot } from 'react-dom/client';
import '../../../src/app/globals.css';
import { PlanUsageCard } from '@/components/settings/PlanUsageCard';

if (new URLSearchParams(location.search).get('theme') === 'dark') document.documentElement.classList.add('dark');
createRoot(document.getElementById('root')!).render(<div className="p-4"><PlanUsageCard /></div>);
