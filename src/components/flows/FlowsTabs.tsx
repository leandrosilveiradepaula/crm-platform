'use client';

import type { ReactNode } from 'react';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';

/** Fluxos: the attendance flows the assistant follows, and the automatic ones. */
export function FlowsTabs({ attendance, automatic }: { attendance: ReactNode; automatic: ReactNode }) {
    return (
        <Tabs defaultValue="attendance" className="gap-4">
            <TabsList aria-label="Tipos de fluxo">
                <TabsTrigger value="attendance">Atendimento</TabsTrigger>
                <TabsTrigger value="automatic">Automáticos</TabsTrigger>
            </TabsList>
            <TabsContent value="attendance" className="mt-0 outline-none">{attendance}</TabsContent>
            <TabsContent value="automatic" className="mt-0 outline-none">{automatic}</TabsContent>
        </Tabs>
    );
}
