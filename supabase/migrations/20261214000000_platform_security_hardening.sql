-- Revisão de segurança (03/12/2026), avisos do Supabase Advisor.
--
-- 1. Funções sem search_path fixo: um objeto homônimo em outro schema do
--    caminho de busca poderia ser usado no lugar do esperado.
-- 2. Funções de gatilho com SECURITY DEFINER ficavam chamáveis por qualquer
--    usuário logado pela API (/rest/v1/rpc/...). Gatilhos continuam
--    disparando sem esse privilégio; só a chamada direta deixa de existir.
--    is_admin_or_manager() e is_manager() ficam como estão: as políticas de
--    RLS as chamam com o papel de quem consulta.

DO $hardening$
BEGIN
  IF to_regprocedure('public.update_modified_column_installments()') IS NOT NULL THEN
    ALTER FUNCTION public.update_modified_column_installments() SET search_path = public, pg_temp;
  END IF;
  IF to_regprocedure('public.normalize_casing(text)') IS NOT NULL THEN
    ALTER FUNCTION public.normalize_casing(text) SET search_path = public, pg_temp;
  END IF;
  IF to_regprocedure('public.update_updated_at_column()') IS NOT NULL THEN
    ALTER FUNCTION public.update_updated_at_column() SET search_path = public, pg_temp;
  END IF;
END;
$hardening$;

DO $revoke$
DECLARE fn text;
BEGIN
  FOREACH fn IN ARRAY ARRAY[
    'public.calculate_deal_health()',
    'public.handle_deal_won_gamification()',
    'public.handle_new_user()',
    'public.log_activity()'
  ]
  LOOP
    IF to_regprocedure(fn) IS NOT NULL THEN
      EXECUTE format('REVOKE EXECUTE ON FUNCTION %s FROM PUBLIC, anon, authenticated', fn);
    END IF;
  END LOOP;
END;
$revoke$;
