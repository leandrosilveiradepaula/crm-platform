import React from 'react';
import { createRoot } from 'react-dom/client';
import '../../../src/app/globals.css';
import { AppointmentPriceEditor } from '@/components/agenda/AppointmentPriceEditor';

createRoot(document.getElementById('root')!).render(<main className="mx-auto max-w-sm p-4"><AppointmentPriceEditor appointmentId="fixture" /></main>);
