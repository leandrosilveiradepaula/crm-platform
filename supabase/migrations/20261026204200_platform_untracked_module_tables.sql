-- CRM Platform: module tables referenced by the application and by the
-- authoritative RLS migration but never created by the source migration
-- history (they existed only in the source's hosted database).
-- Columns are reconstructed from the application code that reads/writes
-- them (server actions, services, hooks). Reconstruction, not a dump:
-- see docs/handoff/DATABASE_BASELINE.md. RLS enabled, no anon access;
-- 20261026204500_crm_authoritative_tenant_rls.sql finalizes privileges.

-- Settings → Price lists (src/app/(dashboard)/settings/price-lists-actions.ts)
CREATE TABLE IF NOT EXISTS public.price_lists (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  name text NOT NULL,
  manufacturer text,
  file_name text,
  total_products integer NOT NULL DEFAULT 0,
  updated_products integer NOT NULL DEFAULT 0,
  created_products integer NOT NULL DEFAULT 0,
  errors jsonb,
  uploaded_at timestamptz NOT NULL DEFAULT now(),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.price_list_templates (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  manufacturer text NOT NULL,
  column_mapping jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT price_list_templates_manufacturer_organization_id_key UNIQUE (manufacturer, organization_id)
);
ALTER TABLE public.products
  ADD COLUMN IF NOT EXISTS cost numeric,
  ADD COLUMN IF NOT EXISTS last_price_update timestamptz,
  ADD COLUMN IF NOT EXISTS price_list_id uuid REFERENCES public.price_lists(id) ON DELETE SET NULL;
CREATE TABLE IF NOT EXISTS public.product_price_history (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  product_id uuid REFERENCES public.products(id) ON DELETE CASCADE,
  price_list_id uuid REFERENCES public.price_lists(id) ON DELETE SET NULL,
  old_cost numeric,
  new_cost numeric,
  created_at timestamptz NOT NULL DEFAULT now()
);

-- Technical handover (src/services/HandoverService.ts, src/hooks/useHandover.ts)
CREATE TABLE IF NOT EXISTS public.project_handovers (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  deal_id uuid NOT NULL,
  technical_lead_id uuid REFERENCES public.profiles(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'pending',
  checklist_data jsonb NOT NULL DEFAULT '{}'::jsonb,
  acceptance_term_url text,
  completed_at timestamptz,
  created_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT project_handovers_deal_id_fkey FOREIGN KEY (deal_id) REFERENCES public.deals(id) ON DELETE CASCADE
);

-- Purchases (src/app/(dashboard)/purchases/purchase-orders-actions.ts)
CREATE TABLE IF NOT EXISTS public.purchase_orders (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  sales_order_id uuid REFERENCES public.sales_orders(id) ON DELETE SET NULL,
  distributor_id uuid,
  distributor_branch_id uuid REFERENCES public.account_branches(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'draft',
  expected_delivery_date date,
  tracking_code text,
  notes text,
  created_by uuid REFERENCES auth.users(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT purchase_orders_distributor_id_fkey FOREIGN KEY (distributor_id) REFERENCES public.accounts(id) ON DELETE SET NULL
);

-- Gamification (src/app/(dashboard)/gamification/actions.ts)
CREATE TABLE IF NOT EXISTS public.gamification_badges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid,
  name text NOT NULL,
  description text,
  icon text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.user_scores (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  total_score integer NOT NULL DEFAULT 0,
  deals_won_count integer NOT NULL DEFAULT 0,
  revenue_generated numeric NOT NULL DEFAULT 0,
  current_streak integer NOT NULL DEFAULT 0,
  updated_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (organization_id, user_id)
);
CREATE TABLE IF NOT EXISTS public.user_badges (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
  badge_id uuid NOT NULL REFERENCES public.gamification_badges(id) ON DELETE CASCADE,
  awarded_at timestamptz NOT NULL DEFAULT now()
);

-- Referenced only by privilege hardening in the authoritative RLS migration;
-- not used by the application. Kept minimal and server-only.
CREATE TABLE IF NOT EXISTS public.organization_settings (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid,
  settings jsonb NOT NULL DEFAULT '{}'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.omnichannel_conversations (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS public.omnichannel_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  organization_id uuid,
  conversation_id uuid REFERENCES public.omnichannel_conversations(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now()
);

DO $platform_lockdown$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['price_lists','price_list_templates','product_price_history','project_handovers',
    'purchase_orders','gamification_badges','user_scores','user_badges','organization_settings',
    'omnichannel_conversations','omnichannel_messages']
  LOOP
    EXECUTE format('ALTER TABLE public.%I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('REVOKE ALL ON TABLE public.%I FROM anon', t);
    EXECUTE format('GRANT ALL ON TABLE public.%I TO service_role', t);
  END LOOP;
END;
$platform_lockdown$;
