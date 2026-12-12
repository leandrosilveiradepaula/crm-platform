import {
    BarChart3, Bell, Bot, Building2, CalendarDays, CircleDollarSign, Contact, FileText, Gauge, Inbox, Kanban, LayoutDashboard, ListChecks, MessageSquareMore, MessagesSquare, Package, PieChart, Plug, Receipt, Route, ScrollText, Settings, Sun, Tags, Target, Users, Wallet, Workflow, Zap,
} from 'lucide-react';
import type { LucideIcon } from 'lucide-react';
import type { NavIcon } from '@/config/workspace';

/** One icon per menu destination; shared by the menus and the page headers, free of auth or data imports. */
export const NAV_ICONS: Readonly<Record<NavIcon, LucideIcon>> = {
    today: Sun,
    dashboard: LayoutDashboard,
    conversations: MessagesSquare,
    journey: Route,
    agenda: CalendarDays,
    tasks: ListChecks,
    indicators: Gauge,
    settings: Settings,
    pipeline: Kanban,
    leads: Users,
    companies: Building2,
    contacts: Contact,
    contracts: ScrollText,
    sales: CircleDollarSign,
    orders: Receipt,
    products: Package,
    'price-lists': Tags,
    proposals: FileText,
    inbox: Inbox,
    automations: Zap,
    'service-desk': Bell,
    reports: PieChart,
    goals: Target,
    integrations: Plug,
    statistics: BarChart3,
    assistant: Bot,
    'team-chat': MessageSquareMore,
    flows: Workflow,
    wallet: Wallet,
    receipt: Receipt,
};
