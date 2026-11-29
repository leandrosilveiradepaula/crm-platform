-- CRM Platform: alinha a estrutura reconstruída à estrutura real da origem.
--
-- Fonte: fotografia somente de catálogo do banco hospedado do CRM Infodive
-- (scripts/schema-compare/partes, exportada pelo proprietário em 29/11/2026,
-- sem dados). Relatório e decisões: docs/handoff/SCHEMA_COMPARISON.md.
--
-- Regras aplicadas:
--   * colunas, defaults, checks, FKs e índices que só existiam na origem são
--     adicionados como na origem;
--   * o que a reconstrução inventou diferente da origem passa a ser igual à
--     origem;
--   * endurecimentos deliberados do destino ficam (organization_id e RLS por
--     tenant, NOT NULL com default, FKs para profiles usadas nos embeds);
--   * UNIQUE globais da origem viram UNIQUE por organização (multiempresa).
-- Idempotente; não toca migrations históricas nem dados.

-- 1. Colunas que só existiam na origem ------------------------------------

-- proposal_versions: a reconstrução nomeou version/content; a origem usa
-- version_number/data. Renomeia em vez de duplicar.
DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
             AND table_name = 'proposal_versions' AND column_name = 'version')
     AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
             AND table_name = 'proposal_versions' AND column_name = 'version_number') THEN
    ALTER TABLE public.proposal_versions RENAME COLUMN version TO version_number;
  END IF;
  IF EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
             AND table_name = 'proposal_versions' AND column_name = 'content')
     AND NOT EXISTS (SELECT 1 FROM information_schema.columns WHERE table_schema = 'public'
             AND table_name = 'proposal_versions' AND column_name = 'data') THEN
    ALTER TABLE public.proposal_versions RENAME COLUMN content TO data;
  END IF;
END $$;
ALTER TABLE public.proposal_versions ALTER COLUMN data DROP DEFAULT;
ALTER TABLE public.proposal_versions ALTER COLUMN data SET NOT NULL;

ALTER TABLE public.account_contacts ADD COLUMN IF NOT EXISTS phone text;
ALTER TABLE public.accounts ADD COLUMN IF NOT EXISTS owner_id uuid;
ALTER TABLE public.api_keys ADD COLUMN IF NOT EXISTS last_used timestamp with time zone;
ALTER TABLE public.api_keys ADD COLUMN IF NOT EXISTS updated_at timestamp with time zone DEFAULT now();
ALTER TABLE public.automation_logs ADD COLUMN IF NOT EXISTS details jsonb DEFAULT '{}'::jsonb;
ALTER TABLE public.automation_logs ADD COLUMN IF NOT EXISTS entity_id uuid;
ALTER TABLE public.automation_logs ADD COLUMN IF NOT EXISTS triggered_at timestamp with time zone DEFAULT now();
ALTER TABLE public.automations ADD COLUMN IF NOT EXISTS actions jsonb DEFAULT '[]'::jsonb;
ALTER TABLE public.automations ADD COLUMN IF NOT EXISTS category text DEFAULT 'custom'::text;
ALTER TABLE public.automations ADD COLUMN IF NOT EXISTS conditions jsonb DEFAULT '[]'::jsonb;
ALTER TABLE public.automations ADD COLUMN IF NOT EXISTS created_by uuid;
ALTER TABLE public.automations ADD COLUMN IF NOT EXISTS last_run_at timestamp with time zone;
ALTER TABLE public.automations ADD COLUMN IF NOT EXISTS user_id uuid;
ALTER TABLE public.deal_activities ADD COLUMN IF NOT EXISTS date timestamp with time zone DEFAULT now();
ALTER TABLE public.deal_products ADD COLUMN IF NOT EXISTS notes text;
ALTER TABLE public.deal_products ADD COLUMN IF NOT EXISTS quote_id uuid;
ALTER TABLE public.deal_products ADD COLUMN IF NOT EXISTS tech_details text;
ALTER TABLE public.deal_quotes ADD COLUMN IF NOT EXISTS is_primary boolean DEFAULT false NOT NULL;
ALTER TABLE public.deal_quotes ADD COLUMN IF NOT EXISTS title text NOT NULL;
ALTER TABLE public.deal_quotes ADD COLUMN IF NOT EXISTS updated_at timestamp with time zone DEFAULT now();
ALTER TABLE public.deals ADD COLUMN IF NOT EXISTS client_contact_last_interaction timestamp without time zone;
ALTER TABLE public.deals ADD COLUMN IF NOT EXISTS client_contact_notes text;
ALTER TABLE public.deals ADD COLUMN IF NOT EXISTS client_contact_role text;
ALTER TABLE public.deals ADD COLUMN IF NOT EXISTS commission_paid_at timestamp with time zone;
ALTER TABLE public.deals ADD COLUMN IF NOT EXISTS commission_status character varying(20) DEFAULT 'pending'::character varying;
ALTER TABLE public.deals ADD COLUMN IF NOT EXISTS commission_value_final numeric(15,2);
ALTER TABLE public.deals ADD COLUMN IF NOT EXISTS contact_email text;
ALTER TABLE public.deals ADD COLUMN IF NOT EXISTS contact_name text;
ALTER TABLE public.deals ADD COLUMN IF NOT EXISTS contact_phone text;
ALTER TABLE public.deals ADD COLUMN IF NOT EXISTS distributor_contact_last_interaction timestamp without time zone;
ALTER TABLE public.deals ADD COLUMN IF NOT EXISTS distributor_contact_notes text;
ALTER TABLE public.deals ADD COLUMN IF NOT EXISTS distributor_contact_role text;
ALTER TABLE public.deals ADD COLUMN IF NOT EXISTS last_health_check_at timestamp with time zone DEFAULT now();
ALTER TABLE public.deals ADD COLUMN IF NOT EXISTS lead_id uuid;
ALTER TABLE public.deals ADD COLUMN IF NOT EXISTS lead_source text;
ALTER TABLE public.deals ADD COLUMN IF NOT EXISTS manufacturer_contact_last_interaction timestamp without time zone;
ALTER TABLE public.deals ADD COLUMN IF NOT EXISTS manufacturer_contact_notes text;
ALTER TABLE public.deals ADD COLUMN IF NOT EXISTS manufacturer_contact_role text;
ALTER TABLE public.deals ADD COLUMN IF NOT EXISTS next_step text;
ALTER TABLE public.deals ADD COLUMN IF NOT EXISTS sentiment_score numeric DEFAULT 0;
ALTER TABLE public.documents ADD COLUMN IF NOT EXISTS parent_id uuid;
ALTER TABLE public.documents ADD COLUMN IF NOT EXISTS quote_id uuid;
ALTER TABLE public.documents ADD COLUMN IF NOT EXISTS version integer DEFAULT 1 NOT NULL;
ALTER TABLE public.gamification_badges ADD COLUMN IF NOT EXISTS min_score integer DEFAULT 0;
ALTER TABLE public.integrations ADD COLUMN IF NOT EXISTS updated_at timestamp with time zone DEFAULT now();
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS complement text;
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS ie text;
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS number text;
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS owner text;
ALTER TABLE public.leads ADD COLUMN IF NOT EXISTS score integer DEFAULT 50;
ALTER TABLE public.omnichannel_conversations ADD COLUMN IF NOT EXISTS channel text NOT NULL;
ALTER TABLE public.omnichannel_conversations ADD COLUMN IF NOT EXISTS contact_id uuid;
ALTER TABLE public.omnichannel_conversations ADD COLUMN IF NOT EXISTS deal_id uuid NOT NULL;
ALTER TABLE public.omnichannel_conversations ADD COLUMN IF NOT EXISTS last_message_at timestamp with time zone DEFAULT now();
ALTER TABLE public.omnichannel_conversations ADD COLUMN IF NOT EXISTS status text DEFAULT 'active'::text;
ALTER TABLE public.omnichannel_messages ADD COLUMN IF NOT EXISTS content text;
ALTER TABLE public.omnichannel_messages ADD COLUMN IF NOT EXISTS direction text NOT NULL;
ALTER TABLE public.omnichannel_messages ADD COLUMN IF NOT EXISTS metadata jsonb DEFAULT '{}'::jsonb;
ALTER TABLE public.omnichannel_messages ADD COLUMN IF NOT EXISTS read_at timestamp with time zone;
ALTER TABLE public.omnichannel_messages ADD COLUMN IF NOT EXISTS sender_id uuid;
ALTER TABLE public.omnichannel_messages ADD COLUMN IF NOT EXISTS sentiment text;
ALTER TABLE public.organization_settings ADD COLUMN IF NOT EXISTS key text NOT NULL;
ALTER TABLE public.organization_settings ADD COLUMN IF NOT EXISTS updated_by uuid;
ALTER TABLE public.organization_settings ADD COLUMN IF NOT EXISTS value jsonb NOT NULL;
ALTER TABLE public.products ADD COLUMN IF NOT EXISTS pricing_model text DEFAULT 'one_time'::text;
ALTER TABLE public.proposals ADD COLUMN IF NOT EXISTS interaction_status text DEFAULT 'draft'::text;
ALTER TABLE public.proposals ADD COLUMN IF NOT EXISTS items jsonb DEFAULT '{"products": [], "sections": []}'::jsonb;
ALTER TABLE public.proposals ADD COLUMN IF NOT EXISTS rejection_reason text;
ALTER TABLE public.proposals ADD COLUMN IF NOT EXISTS signer_ip text;
ALTER TABLE public.proposals ADD COLUMN IF NOT EXISTS signer_name text;
ALTER TABLE public.proposals ADD COLUMN IF NOT EXISTS value numeric DEFAULT 0;
ALTER TABLE public.proposals ADD COLUMN IF NOT EXISTS views_count integer DEFAULT 0;
ALTER TABLE public.sales_orders ADD COLUMN IF NOT EXISTS invoice_number text;
ALTER TABLE public.sales_orders ADD COLUMN IF NOT EXISTS tracking_code text;
ALTER TABLE public.user_scores ADD COLUMN IF NOT EXISTS last_activity_at timestamp with time zone DEFAULT now();
ALTER TABLE public.webhooks ADD COLUMN IF NOT EXISTS updated_at timestamp with time zone DEFAULT now();

-- 2. Tipos ----------------------------------------------------------------

-- Gamificação: a origem usa identificadores de medalha em texto.
ALTER TABLE public.user_badges DROP CONSTRAINT IF EXISTS user_badges_badge_id_fkey;
ALTER TABLE public.gamification_badges ALTER COLUMN id DROP DEFAULT;
ALTER TABLE public.gamification_badges ALTER COLUMN id TYPE text USING id::text;
ALTER TABLE public.user_badges ALTER COLUMN badge_id TYPE text USING badge_id::text;
ALTER TABLE public.user_badges ADD CONSTRAINT user_badges_badge_id_fkey
  FOREIGN KEY (badge_id) REFERENCES public.gamification_badges(id);

-- user_scores: uma linha por usuário (PK user_id), como na origem.
ALTER TABLE public.user_scores DROP CONSTRAINT IF EXISTS user_scores_pkey;
ALTER TABLE public.user_scores DROP CONSTRAINT IF EXISTS user_scores_organization_id_user_id_key;
ALTER TABLE public.user_scores DROP COLUMN IF EXISTS id;
ALTER TABLE public.user_scores ADD CONSTRAINT user_scores_pkey PRIMARY KEY (user_id);

-- deals.risk_factors: jsonb na origem (lista de textos em JSON).
DO $$
BEGIN
  IF (SELECT data_type FROM information_schema.columns WHERE table_schema = 'public'
      AND table_name = 'deals' AND column_name = 'risk_factors') = 'ARRAY' THEN
    ALTER TABLE public.deals ALTER COLUMN risk_factors TYPE jsonb USING to_jsonb(risk_factors);
  END IF;
END $$;
ALTER TABLE public.deals ALTER COLUMN risk_factors SET DEFAULT '[]'::jsonb;

-- Valores monetários e metas com 2 casas, como na origem.
ALTER TABLE public.proposals ALTER COLUMN discount TYPE numeric(15,2);
ALTER TABLE public.proposals ALTER COLUMN subtotal TYPE numeric(15,2);
ALTER TABLE public.proposals ALTER COLUMN total TYPE numeric(15,2);
ALTER TABLE public.profiles ALTER COLUMN yearly_goal TYPE numeric(15,2);
ALTER TABLE public.deals ALTER COLUMN commission_deduction TYPE numeric;
ALTER TABLE public.deals ALTER COLUMN commission_deduction SET DEFAULT 18.00;

-- 3. Defaults da origem ---------------------------------------------------
ALTER TABLE public.accounts ALTER COLUMN relationship_type SET DEFAULT 'Cliente'::text;
ALTER TABLE public.accounts ALTER COLUMN tags SET DEFAULT '{}'::text[];
ALTER TABLE public.audit_logs ALTER COLUMN ip_address DROP DEFAULT;
ALTER TABLE public.automations ALTER COLUMN is_active SET DEFAULT true;
ALTER TABLE public.campaigns ALTER COLUMN active SET DEFAULT true;
ALTER TABLE public.deals ALTER COLUMN billing_type DROP DEFAULT;
ALTER TABLE public.deals ALTER COLUMN health_score SET DEFAULT 100;
ALTER TABLE public.deals ALTER COLUMN health_trend SET DEFAULT 'stable'::text;
ALTER TABLE public.deals ALTER COLUMN probability SET DEFAULT 20;
ALTER TABLE public.deals ALTER COLUMN stage SET DEFAULT 'lead'::text;
ALTER TABLE public.deals ALTER COLUMN tags SET DEFAULT '{}'::text[];
ALTER TABLE public.products ALTER COLUMN cost SET DEFAULT 0;
ALTER TABLE public.products ALTER COLUMN price SET DEFAULT 0;
ALTER TABLE public.profiles ALTER COLUMN quarterly_goals SET DEFAULT '{"q1": 0, "q2": 0, "q3": 0, "q4": 0}'::jsonb;
ALTER TABLE public.profiles ALTER COLUMN role SET DEFAULT 'vendedor'::text;
ALTER TABLE public.profiles ALTER COLUMN updated_at SET DEFAULT now();
ALTER TABLE public.proposals ALTER COLUMN content_json SET DEFAULT '{}'::jsonb;
ALTER TABLE public.proposals ALTER COLUMN products_json SET DEFAULT '[]'::jsonb;
ALTER TABLE public.project_handovers ALTER COLUMN created_by SET DEFAULT auth.uid();
ALTER TABLE public.purchase_orders ALTER COLUMN created_by SET DEFAULT auth.uid();
ALTER TABLE public.sales_orders ALTER COLUMN created_by SET DEFAULT auth.uid();
ALTER TABLE public.profiles ALTER COLUMN dashboard_config SET DEFAULT '[{"id": "stats", "colSpan": "lg:col-span-3", "isVisible": true}, {"id": "chart", "colSpan": "lg:col-span-2", "isVisible": true}, {"id": "recent_deals", "colSpan": "lg:col-span-1", "isVisible": true}, {"id": "performers", "colSpan": "lg:col-span-1", "isVisible": true}, {"id": "funnel", "colSpan": "lg:col-span-1", "isVisible": true}, {"id": "health", "colSpan": "lg:col-span-1", "isVisible": true}]'::jsonb;

-- 4. NOT NULL que a origem exige ------------------------------------------
-- (o destino mantém os NOT NULL extras que já tinha: organization_id,
-- created_at e contadores com default.)
ALTER TABLE public.account_contacts ALTER COLUMN email SET NOT NULL;
ALTER TABLE public.automation_logs ALTER COLUMN status SET NOT NULL;
ALTER TABLE public.deal_activities ALTER COLUMN description SET NOT NULL;
ALTER TABLE public.deal_quotes ALTER COLUMN deal_id SET NOT NULL;
ALTER TABLE public.deal_quotes ALTER COLUMN organization_id SET NOT NULL;
ALTER TABLE public.deals ALTER COLUMN company SET NOT NULL;
ALTER TABLE public.documents ALTER COLUMN entity_id SET NOT NULL;
ALTER TABLE public.documents ALTER COLUMN entity_type SET NOT NULL;
ALTER TABLE public.documents ALTER COLUMN file_path SET NOT NULL;
ALTER TABLE public.documents ALTER COLUMN file_size SET NOT NULL;
ALTER TABLE public.documents ALTER COLUMN file_type SET NOT NULL;
ALTER TABLE public.documents ALTER COLUMN name SET NOT NULL;
ALTER TABLE public.documents ALTER COLUMN organization_id SET NOT NULL;
ALTER TABLE public.leads ALTER COLUMN company SET NOT NULL;
ALTER TABLE public.leads ALTER COLUMN contact_name SET NOT NULL;
ALTER TABLE public.omnichannel_messages ALTER COLUMN conversation_id SET NOT NULL;
ALTER TABLE public.products ALTER COLUMN brand SET NOT NULL;
ALTER TABLE public.products ALTER COLUMN category SET NOT NULL;
ALTER TABLE public.sales_order_items ALTER COLUMN sales_order_id SET NOT NULL;
ALTER TABLE public.sales_orders ALTER COLUMN deal_id SET NOT NULL;

-- 5. Constraints ----------------------------------------------------------
DO $$
DECLARE
  c record;
BEGIN
  FOR c IN SELECT * FROM (VALUES
    ('accounts', 'accounts_owner_id_fkey', 'FOREIGN KEY (owner_id) REFERENCES auth.users(id)'),
    ('automations', 'automations_created_by_fkey', 'FOREIGN KEY (created_by) REFERENCES auth.users(id)'),
    ('automations', 'automations_user_id_fkey', 'FOREIGN KEY (user_id) REFERENCES auth.users(id)'),
    ('deal_products', 'deal_products_quote_id_fkey', 'FOREIGN KEY (quote_id) REFERENCES public.deal_quotes(id) ON DELETE CASCADE'),
    ('deals', 'deals_billing_type_check', 'CHECK (billing_type = ANY (ARRAY[''direct''::text, ''indirect''::text]))'),
    ('deals', 'deals_client_contact_role_check', 'CHECK (client_contact_role = ANY (ARRAY[''principal''::text, ''tecnico''::text, ''financeiro''::text, ''comercial''::text]))'),
    ('deals', 'deals_distributor_contact_role_check', 'CHECK (distributor_contact_role = ANY (ARRAY[''principal''::text, ''tecnico''::text, ''financeiro''::text, ''comercial''::text]))'),
    ('deals', 'deals_manufacturer_contact_role_check', 'CHECK (manufacturer_contact_role = ANY (ARRAY[''principal''::text, ''tecnico''::text, ''financeiro''::text, ''comercial''::text]))'),
    ('deals', 'deals_commission_status_check', 'CHECK (commission_status::text = ANY (ARRAY[''pending''::character varying, ''paid''::character varying, ''cancelled''::character varying]::text[]))'),
    ('deals', 'deals_lead_id_fkey', 'FOREIGN KEY (lead_id) REFERENCES public.leads(id) ON DELETE SET NULL'),
    ('documents', 'documents_parent_id_fkey', 'FOREIGN KEY (parent_id) REFERENCES public.documents(id) ON DELETE CASCADE'),
    ('documents', 'documents_quote_id_fkey', 'FOREIGN KEY (quote_id) REFERENCES public.deal_quotes(id) ON DELETE CASCADE'),
    ('omnichannel_conversations', 'omnichannel_conversations_channel_check', 'CHECK (channel = ANY (ARRAY[''whatsapp''::text, ''email''::text, ''linkedin''::text, ''phone''::text]))'),
    ('omnichannel_conversations', 'omnichannel_conversations_contact_id_fkey', 'FOREIGN KEY (contact_id) REFERENCES public.account_contacts(id)'),
    ('omnichannel_conversations', 'omnichannel_conversations_deal_id_fkey', 'FOREIGN KEY (deal_id) REFERENCES public.deals(id) ON DELETE CASCADE'),
    ('omnichannel_messages', 'omnichannel_messages_direction_check', 'CHECK (direction = ANY (ARRAY[''inbound''::text, ''outbound''::text]))'),
    ('omnichannel_messages', 'omnichannel_messages_sender_id_fkey', 'FOREIGN KEY (sender_id) REFERENCES auth.users(id)'),
    ('organization_settings', 'organization_settings_updated_by_fkey', 'FOREIGN KEY (updated_by) REFERENCES public.profiles(id)'),
    ('project_handovers', 'project_handovers_status_check', 'CHECK (status = ANY (ARRAY[''pending''::text, ''in_progress''::text, ''completed''::text]))'),
    ('proposal_versions', 'proposal_versions_created_by_fkey', 'FOREIGN KEY (created_by) REFERENCES auth.users(id)'),
    ('proposals', 'proposals_account_id_fkey', 'FOREIGN KEY (account_id) REFERENCES public.accounts(id) ON DELETE SET NULL'),
    ('proposals', 'proposals_lead_id_fkey', 'FOREIGN KEY (lead_id) REFERENCES public.leads(id) ON DELETE SET NULL'),
    ('proposals', 'proposals_interaction_status_check', 'CHECK (interaction_status = ANY (ARRAY[''draft''::text, ''sent''::text, ''viewed''::text, ''accepted''::text, ''rejected''::text, ''signed''::text]))'),
    ('purchase_orders', 'purchase_orders_status_check', 'CHECK (status = ANY (ARRAY[''draft''::text, ''sent''::text, ''confirmed''::text, ''delivered''::text, ''cancelled''::text]))'),
    ('sales_orders', 'sales_orders_distributor_branch_id_fkey', 'FOREIGN KEY (distributor_branch_id) REFERENCES public.account_branches(id)'),
    ('sales_orders', 'sales_orders_distributor_id_fkey', 'FOREIGN KEY (distributor_id) REFERENCES public.accounts(id)'),
    ('user_badges', 'user_badges_user_id_badge_id_key', 'UNIQUE (user_id, badge_id)'),
    -- UNIQUE globais da origem, aplicados por organização.
    ('accounts', 'accounts_organization_id_cnpj_key', 'UNIQUE (organization_id, cnpj)'),
    ('products', 'products_organization_id_sku_key', 'UNIQUE (organization_id, sku)'),
    ('integrations', 'integrations_organization_id_provider_key', 'UNIQUE (organization_id, provider)'),
    ('organization_settings', 'organization_settings_organization_id_key_key', 'UNIQUE (organization_id, key)')
  ) AS t(tbl, name, def)
  LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = c.name
                   AND conrelid = format('public.%I', c.tbl)::regclass) THEN
      EXECUTE format('ALTER TABLE public.%I ADD CONSTRAINT %I %s', c.tbl, c.name, c.def);
    END IF;
  END LOOP;
END $$;

-- Ações ON DELETE e listas de status como na origem (mesmo alvo da FK).
ALTER TABLE public.automation_logs DROP CONSTRAINT IF EXISTS automation_logs_automation_id_fkey;
ALTER TABLE public.automation_logs ADD CONSTRAINT automation_logs_automation_id_fkey
  FOREIGN KEY (automation_id) REFERENCES public.automations(id) ON DELETE SET NULL;
ALTER TABLE public.deal_products DROP CONSTRAINT IF EXISTS deal_products_distributor_id_fkey;
ALTER TABLE public.deal_products ADD CONSTRAINT deal_products_distributor_id_fkey
  FOREIGN KEY (distributor_id) REFERENCES public.accounts(id);
ALTER TABLE public.deals DROP CONSTRAINT IF EXISTS deals_client_contact_id_fkey;
ALTER TABLE public.deals ADD CONSTRAINT deals_client_contact_id_fkey
  FOREIGN KEY (client_contact_id) REFERENCES public.account_contacts(id);
ALTER TABLE public.deals DROP CONSTRAINT IF EXISTS deals_manufacturer_contact_id_fkey;
ALTER TABLE public.deals ADD CONSTRAINT deals_manufacturer_contact_id_fkey
  FOREIGN KEY (manufacturer_contact_id) REFERENCES public.account_contacts(id);
ALTER TABLE public.proposals DROP CONSTRAINT IF EXISTS proposals_deal_id_fkey;
ALTER TABLE public.proposals ADD CONSTRAINT proposals_deal_id_fkey
  FOREIGN KEY (deal_id) REFERENCES public.deals(id) ON DELETE SET NULL;
ALTER TABLE public.purchase_orders DROP CONSTRAINT IF EXISTS purchase_orders_distributor_branch_id_fkey;
ALTER TABLE public.purchase_orders ADD CONSTRAINT purchase_orders_distributor_branch_id_fkey
  FOREIGN KEY (distributor_branch_id) REFERENCES public.account_branches(id);
ALTER TABLE public.purchase_orders DROP CONSTRAINT IF EXISTS purchase_orders_distributor_id_fkey;
ALTER TABLE public.purchase_orders ADD CONSTRAINT purchase_orders_distributor_id_fkey
  FOREIGN KEY (distributor_id) REFERENCES public.accounts(id);
ALTER TABLE public.sales_orders DROP CONSTRAINT IF EXISTS sales_orders_deal_id_fkey;
ALTER TABLE public.sales_orders ADD CONSTRAINT sales_orders_deal_id_fkey
  FOREIGN KEY (deal_id) REFERENCES public.deals(id) ON DELETE CASCADE;
-- A aplicação grava 'error' (src/hooks/useWebhooks.ts), como a origem.
ALTER TABLE public.webhooks DROP CONSTRAINT IF EXISTS webhooks_status_check;
ALTER TABLE public.webhooks ADD CONSTRAINT webhooks_status_check
  CHECK (status = ANY (ARRAY['active'::text, 'inactive'::text, 'error'::text]));

-- 6. Índices da origem ----------------------------------------------------
CREATE INDEX IF NOT EXISTS idx_accounts_logo ON public.accounts USING btree (logo_url) WHERE (logo_url IS NOT NULL);
CREATE INDEX IF NOT EXISTS idx_deals_account_id ON public.deals USING btree (account_id);
CREATE INDEX IF NOT EXISTS idx_deals_client_contact ON public.deals USING btree (client_contact_id);
CREATE INDEX IF NOT EXISTS idx_deals_commission_paid_at ON public.deals USING btree (commission_paid_at);
CREATE INDEX IF NOT EXISTS idx_deals_commission_status ON public.deals USING btree (commission_status);
CREATE INDEX IF NOT EXISTS idx_deals_distributor_contact ON public.deals USING btree (distributor_contact_id);
CREATE INDEX IF NOT EXISTS idx_deals_loss_reason ON public.deals USING btree (loss_reason);
CREATE INDEX IF NOT EXISTS idx_deals_manufacturer_contact ON public.deals USING btree (manufacturer_contact_id);
CREATE INDEX IF NOT EXISTS idx_deals_won_at ON public.deals USING btree (won_at);
CREATE INDEX IF NOT EXISTS documents_entity_idx ON public.documents USING btree (organization_id, entity_type, entity_id);
CREATE INDEX IF NOT EXISTS idx_documents_parent_id ON public.documents USING btree (parent_id);
CREATE INDEX IF NOT EXISTS idx_documents_quote_id ON public.documents USING btree (quote_id);
CREATE INDEX IF NOT EXISTS idx_omni_deal ON public.omnichannel_conversations USING btree (deal_id);
CREATE INDEX IF NOT EXISTS idx_omni_messages_conv ON public.omnichannel_messages USING btree (conversation_id);
CREATE INDEX IF NOT EXISTS idx_organization_settings_key ON public.organization_settings USING btree (key);
CREATE INDEX IF NOT EXISTS idx_profiles_organization_id ON public.profiles USING btree (organization_id);
CREATE INDEX IF NOT EXISTS idx_proposal_versions_proposal_id ON public.proposal_versions USING btree (proposal_id);
CREATE INDEX IF NOT EXISTS idx_proposals_account_id ON public.proposals USING btree (account_id);
CREATE INDEX IF NOT EXISTS idx_proposals_deal_id ON public.proposals USING btree (deal_id);
CREATE INDEX IF NOT EXISTS idx_proposals_lead_id ON public.proposals USING btree (lead_id);
