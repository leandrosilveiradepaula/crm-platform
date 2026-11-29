-- CRM Platform: rotinas que existiam só no banco hospedado da origem.
--
-- Código-fonte exportado pelo proprietário do catálogo da origem
-- (scripts/schema-compare/partes/5_codigo_funcoes.sql, 29/11/2026). Nenhuma
-- delas estava em migration ou no repositório. Portadas sem mudança de regra;
-- as adaptações ao destino estão marcadas com "ADAPTADO" e explicadas em
-- docs/handoff/SCHEMA_COMPARISON.md.

-- updated_at automático ----------------------------------------------------
CREATE OR REPLACE FUNCTION public.update_updated_at_column()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$function$
;

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['api_keys', 'automations', 'integrations', 'proposals', 'webhooks'] LOOP
    EXECUTE format('DROP TRIGGER IF EXISTS %I ON public.%I', 'update_' || t || '_updated_at', t);
    EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE ON public.%I FOR EACH ROW EXECUTE FUNCTION public.update_updated_at_column()',
                   'update_' || t || '_updated_at', t);
  END LOOP;
END $$;

-- Saúde do negócio (pontuação, tendência e fatores de risco) -----------------
-- Mantido como na origem, inclusive o estágio 'neogtiation' (grafia da
-- origem, nunca coincide; corrigir mudaria a pontuação em produção).
CREATE OR REPLACE FUNCTION public.calculate_deal_health()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
declare
    days_in_stage int;
    calc_score int := 100;
    factors jsonb := '[]'::jsonb;
    last_act timestamp with time zone;
begin
    -- 1. Get Days in Stage
    days_in_stage := new.days_in_stage;

    -- 2. Stagnation Penalty
    if days_in_stage > 30 then
        calc_score := calc_score - 20;
        factors := factors || '["Estagnado há +30 dias"]'::jsonb;
    elsif days_in_stage > 14 then
        calc_score := calc_score - 10;
        factors := factors || '["Atenção: Estagnado há +14 dias"]'::jsonb;
    end if;

    -- 3. Activity Penalty (Mocked logic if we had an activity join, simplified here)
    -- If we strictly used Postgres we'd join deal_activities, but simpler to rely on app updates or a 'last_interaction' column if it existed.
    -- Assuming baseline health for now.

    -- 4. Value Risk (High value deals are riskier if not engaging)
    if new.value > 100000 and days_in_stage > 7 then
         calc_score := calc_score - 5;
         factors := factors || '["Alto valor sem progresso recente"]'::jsonb;
    end if;

    -- 5. Probability Mismatch
    if new.stage = 'neogtiation' and new.probability < 50 then
        calc_score := calc_score - 15;
        factors := factors || '["Probabilidade baixa para estagio avançado"]'::jsonb;
    end if;

    -- Clamp Score
    if calc_score < 0 then calc_score := 0; end if;

    -- Set Trend
    if calc_score < coalesce(old.health_score, 100) then
        new.health_trend := 'declining';
    elsif calc_score > coalesce(old.health_score, 100) then
        new.health_trend := 'improving';
    else
        new.health_trend := 'stable';
    end if;

    new.health_score := calc_score;
    new.risk_factors := factors;
    new.last_health_check_at := now();

    return new;
end;
$function$
;

DROP TRIGGER IF EXISTS on_deal_update_health ON public.deals;
CREATE TRIGGER on_deal_update_health
  BEFORE UPDATE OF stage, days_in_stage, value, probability ON public.deals
  FOR EACH ROW EXECUTE FUNCTION public.calculate_deal_health();

-- Gamificação ao ganhar um negócio --------------------------------------------
-- ADAPTADO: user_scores e user_badges exigem organization_id no destino
-- (isolamento por organização), preenchido com a organização do negócio.
-- ADAPTADO: a origem tinha as medalhas cadastradas como dados; um banco novo
-- não tem linhas, e a FK de user_badges abortaria a gravação do negócio.
-- A medalha é registrada no catálogo (sem organização) no momento em que é
-- concedida pela primeira vez.
CREATE OR REPLACE FUNCTION public.handle_deal_won_gamification()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
    v_total_deals int;
    v_total_revenue numeric;
    v_deal_days int;
BEGIN
    -- Check if deal is won and user is valid
    IF (NEW.stage = 'won' AND (OLD.stage IS NULL OR OLD.stage != 'won') AND NEW.owner_id IS NOT NULL
        AND NEW.organization_id IS NOT NULL) THEN

        -- 1. Upsert Score and Return new Totals
        INSERT INTO public.user_scores (user_id, organization_id, deals_won_count, revenue_generated, total_score)
        VALUES (
            NEW.owner_id,
            NEW.organization_id,
            1,
            COALESCE(NEW.value, 0),
            100 + (COALESCE(NEW.value, 0) / 1000)::INTEGER -- 100pts base + 1pt per 1k value
        )
        ON CONFLICT (user_id) DO UPDATE SET
            deals_won_count = user_scores.deals_won_count + 1,
            revenue_generated = user_scores.revenue_generated + COALESCE(NEW.value, 0),
            total_score = user_scores.total_score + 100 + (COALESCE(NEW.value, 0) / 1000)::INTEGER,
            last_activity_at = NOW()
        RETURNING deals_won_count, revenue_generated INTO v_total_deals, v_total_revenue;

        -- 2. Check & Award Badges

        -- Badge: Closer de Elite (5+ deals)
        IF v_total_deals >= 5 THEN
            INSERT INTO public.gamification_badges (id, name, description, min_score)
            VALUES ('deal_closer', 'Closer de Elite', '5 ou mais negócios ganhos', 0)
            ON CONFLICT (id) DO NOTHING;
            INSERT INTO public.user_badges (user_id, badge_id, organization_id)
            VALUES (NEW.owner_id, 'deal_closer', NEW.organization_id)
            ON CONFLICT DO NOTHING;
        END IF;

        -- Badge: Rei da Receita (1M+ revenue)
        IF v_total_revenue >= 1000000 THEN
            INSERT INTO public.gamification_badges (id, name, description, min_score)
            VALUES ('revenue_king', 'Rei da Receita', '1 milhão ou mais em receita ganha', 0)
            ON CONFLICT (id) DO NOTHING;
            INSERT INTO public.user_badges (user_id, badge_id, organization_id)
            VALUES (NEW.owner_id, 'revenue_king', NEW.organization_id)
            ON CONFLICT DO NOTHING;
        END IF;

        -- Badge: Fast Track (Closed in < 10 days)
        IF NEW.created_at IS NOT NULL THEN
            v_deal_days := EXTRACT(DAY FROM (NOW() - NEW.created_at));
            IF v_deal_days < 10 THEN
                INSERT INTO public.gamification_badges (id, name, description, min_score)
                VALUES ('fast_track', 'Fast Track', 'Negócio ganho em menos de 10 dias', 0)
                ON CONFLICT (id) DO NOTHING;
                INSERT INTO public.user_badges (user_id, badge_id, organization_id)
                VALUES (NEW.owner_id, 'fast_track', NEW.organization_id)
                ON CONFLICT DO NOTHING;
            END IF;
        END IF;

    END IF;
    RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS on_deal_won_score ON public.deals;
CREATE TRIGGER on_deal_won_score
  AFTER UPDATE OF stage ON public.deals
  FOR EACH ROW EXECUTE FUNCTION public.handle_deal_won_gamification();

-- Perfil criado no cadastro (auth.users) ---------------------------------------
-- O cadastro por convite (src/app/login/actions.ts) faz upsert do perfil
-- depois, com organização e papel do convite; este gatilho garante o e-mail.
CREATE OR REPLACE FUNCTION public.handle_new_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
begin
  insert into public.profiles (id, full_name, email, role, updated_at)
  values (
    new.id,
    coalesce(new.raw_user_meta_data->>'full_name', split_part(new.email, '@', 1)),
    new.email,
    'vendedor',
    now()
  )
  on conflict (id) do update set
    email = excluded.email,
    updated_at = now();
  return new;
end;
$function$
;

DROP TRIGGER IF EXISTS on_auth_user_created ON auth.users;
CREATE TRIGGER on_auth_user_created
  AFTER INSERT ON auth.users
  FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- Papéis ----------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.is_manager()
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
BEGIN
  RETURN EXISTS (
    SELECT 1 FROM profiles
    WHERE id = auth.uid()
    AND role IN ('admin', 'manager')
  );
END;
$function$
;

CREATE OR REPLACE FUNCTION public.is_admin_or_manager()
 RETURNS boolean
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
  select exists (
    select 1 from public.profiles
    where id = auth.uid() and role in ('admin', 'manager', 'gerente')
  );
$function$
;

-- Auditoria de perfis ------------------------------------------------------------
-- ADAPTADO: audit_logs.organization_id é obrigatório no destino. O registro leva
-- a organização do perfil; perfil ainda sem organização (instante do cadastro,
-- antes do upsert do convite) não gera linha, em vez de abortar o cadastro.
CREATE OR REPLACE FUNCTION public.log_activity()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
  current_user_name TEXT;
  action_type TEXT;
  details_text TEXT;
  category_text TEXT;
BEGIN
  -- Get current user name safely
  SELECT full_name INTO current_user_name FROM profiles WHERE id = auth.uid();
  IF current_user_name IS NULL THEN
    current_user_name := 'System/Unknown';
  END IF;

  -- Determine Action and Details based on TG_OP (Trigger Operation)
  IF TG_OP = 'INSERT' THEN
    action_type := TG_TABLE_NAME || ' Created';
    -- Try to capture name or title if exists
    details_text := 'Created new record';
    IF TG_TABLE_NAME = 'deals' THEN details_text := 'Created deal: ' || NEW.title; END IF;
    IF TG_TABLE_NAME = 'profiles' THEN details_text := 'New user registered: ' || NEW.full_name; END IF;

  ELSIF TG_OP = 'UPDATE' THEN
    action_type := TG_TABLE_NAME || ' Updated';
    details_text := 'Updated record ID: ' || NEW.id;

    -- Use JSONB to safely access fields that might not exist on all tables
    -- This prevents "record has no field" errors when the function runs on tables without these columns
    IF TG_TABLE_NAME = 'deals' AND (to_jsonb(OLD)->>'stage') IS DISTINCT FROM (to_jsonb(NEW)->>'stage') THEN
       details_text := 'Changed stage from ' || (to_jsonb(OLD)->>'stage') || ' to ' || (to_jsonb(NEW)->>'stage');
    END IF;
    IF TG_TABLE_NAME = 'profiles' AND (to_jsonb(OLD)->>'role') IS DISTINCT FROM (to_jsonb(NEW)->>'role') THEN
       details_text := 'Role changed to ' || (to_jsonb(NEW)->>'role');
    END IF;

  ELSIF TG_OP = 'DELETE' THEN
    action_type := TG_TABLE_NAME || ' Deleted';
    details_text := 'Deleted record ID: ' || OLD.id;
  END IF;

  -- Determine Category
  category_text := 'system';
  IF TG_TABLE_NAME = 'deals' THEN category_text := 'deal'; END IF;
  IF TG_TABLE_NAME = 'profiles' THEN category_text := 'auth'; END IF;
  IF TG_TABLE_NAME = 'auth.users' THEN category_text := 'auth'; END IF;

  -- Insert into Audit Logs
  IF COALESCE(to_jsonb(NEW)->>'organization_id', to_jsonb(OLD)->>'organization_id') IS NULL THEN
    RETURN NULL;
  END IF;
  INSERT INTO public.audit_logs (organization_id, user_name, action, details, category, ip_address)
  VALUES (
    COALESCE(to_jsonb(NEW)->>'organization_id', to_jsonb(OLD)->>'organization_id')::uuid,
    current_user_name,
    action_type,
    details_text,
    category_text,
    current_setting('request.headers', true)::json->>'x-forwarded-for' -- Try to catch IP
  );

  RETURN NULL; -- For AFTER triggers return value is ignored
END;
$function$
;

DROP TRIGGER IF EXISTS audit_profiles_changes ON public.profiles;
CREATE TRIGGER audit_profiles_changes
  AFTER INSERT OR UPDATE ON public.profiles
  FOR EACH ROW EXECUTE FUNCTION public.log_activity();

-- Sala do negócio: sem e-mail fixo de uma empresa ---------------------------------
-- A origem e a migration histórica devolviam um e-mail fixo da Infodive como
-- contato do responsável. Na plataforma o contato é o e-mail do perfil.
CREATE OR REPLACE FUNCTION public.get_deal_room_by_token(token_input text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'extensions', 'pg_temp'
AS $function$
DECLARE
    room_data jsonb;
BEGIN
    SELECT jsonb_build_object(
        'room', row_to_json(dr),
        'deal', jsonb_build_object(
            'title', d.title,
            'value', d.value,
            'company', d.company,
            'expected_close_date', d.expected_close_date,
            'owner', (
                SELECT jsonb_build_object(
                    'name', p.full_name,
                    'email', p.email,
                    'phone', p.full_name, -- Placeholder
                    'avatar', substring(p.full_name from 1 for 2)
                )
                FROM public.profiles p
                WHERE p.id = d.owner_id
            ),
            'products', (
                SELECT jsonb_agg(row_to_json(dp))
                FROM public.deal_products dp
                WHERE dp.deal_id = d.id
            )
        )
    )
    INTO room_data
    FROM public.deal_rooms dr
    JOIN public.deals d ON d.id = dr.deal_id
    WHERE dr.access_token = token_input AND dr.is_active = true;

    -- Update last access
    IF room_data IS NOT NULL THEN
        UPDATE public.deal_rooms SET last_accessed_at = now() WHERE access_token = token_input;
    END IF;

    RETURN room_data;
END;
$function$;

-- Permissões como na origem: rotinas SECURITY DEFINER executáveis por
-- authenticated e service_role, nunca por anon.
DO $$
DECLARE f text;
BEGIN
  FOREACH f IN ARRAY ARRAY[
    'public.calculate_deal_health()', 'public.handle_deal_won_gamification()',
    'public.handle_new_user()', 'public.is_admin_or_manager()', 'public.is_manager()',
    'public.log_activity()', 'public.get_deal_room_by_token(text)'
  ] LOOP
    EXECUTE format('REVOKE ALL ON FUNCTION %s FROM PUBLIC, anon', f);
    EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO service_role', f);
    IF f <> 'public.get_deal_room_by_token(text)' THEN
      EXECUTE format('GRANT EXECUTE ON FUNCTION %s TO authenticated', f);
    END IF;
  END LOOP;
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'supabase_auth_admin') THEN
    GRANT EXECUTE ON FUNCTION public.handle_new_user() TO supabase_auth_admin;
  END IF;
END $$;

-- Bucket privado de documentos -------------------------------------------------
-- src/services/DocumentService.ts usa o bucket 'documents' (privado na origem,
-- sem políticas: acesso só pelo servidor). Nenhuma migration o criava.
DO $$
BEGIN
  IF to_regclass('storage.buckets') IS NOT NULL THEN
    INSERT INTO storage.buckets (id, name, public) VALUES ('documents', 'documents', false)
    ON CONFLICT (id) DO NOTHING;
  END IF;
END $$;
