-- SaaS isolation: a row of one company can never point at a row of another.
--
-- The server reaches the database with the service role, which skips Row Level Security, so the only barrier
-- between two companies is the application's own filters. The two-company isolation test found writes the
-- services accepted with another company's lead, deal or conversation id (proposals, activities, waitlist,
-- messages): the row stayed in the caller's company, but it pointed at a foreign row, and any later join
-- (for example the lead's name next to a proposal) would have shown it. This closes the whole class in the
-- database: every single-column foreign key between two tables that both carry organization_id gets a trigger
-- that refuses a child whose organization_id differs from its parent's.
--
-- Additive and idempotent. Existing rows are not touched; the check runs only when the reference or the
-- company of a row is written. Rows with no company, or a reference to a parent with no company, are left alone.

-- 1. The check ---------------------------------------------------------------
-- Arguments: parent table, parent key column, the child's column and its type.
CREATE OR REPLACE FUNCTION public.enforce_same_organization()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  value text := to_jsonb(NEW) ->> TG_ARGV[2];
  parent_organization uuid;
BEGIN
  IF value IS NULL OR NEW.organization_id IS NULL THEN
    RETURN NEW;
  END IF;
  EXECUTE format('SELECT organization_id FROM public.%I WHERE %I = $1::%s LIMIT 1', TG_ARGV[0], TG_ARGV[1], TG_ARGV[3])
    INTO parent_organization USING value;
  IF parent_organization IS NOT NULL AND parent_organization IS DISTINCT FROM NEW.organization_id THEN
    RAISE EXCEPTION 'CRM_CROSS_ORGANIZATION_REFERENCE: % % points at a row of another company', TG_TABLE_NAME, TG_ARGV[2]
      USING ERRCODE = '23514';
  END IF;
  RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.enforce_same_organization() FROM PUBLIC, anon, authenticated;

-- 2. The triggers ------------------------------------------------------------
-- Created from the catalog, so every table that exists today is covered and a later migration can call the
-- function again for the tables it adds (the isolation test fails if an eligible reference has no trigger).
CREATE OR REPLACE FUNCTION public.guard_same_organization_references()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  edge record;
  created integer := 0;
  trigger_name text;
BEGIN
  FOR edge IN
    SELECT c.conrelid::regclass AS child, cl.relname AS child_name, a.attname AS child_column,
           pcl.relname AS parent_name, pa.attname AS parent_column, format_type(a.atttypid, a.atttypmod) AS column_type
    FROM pg_constraint c
    JOIN pg_class cl ON cl.oid = c.conrelid
    JOIN pg_class pcl ON pcl.oid = c.confrelid
    JOIN pg_attribute a ON a.attrelid = c.conrelid AND a.attnum = c.conkey[1]
    JOIN pg_attribute pa ON pa.attrelid = c.confrelid AND pa.attnum = c.confkey[1]
    WHERE c.contype = 'f' AND cardinality(c.conkey) = 1
      AND cl.relnamespace = 'public'::regnamespace AND pcl.relnamespace = 'public'::regnamespace
      AND cl.relkind = 'r' AND pcl.relkind = 'r'
      AND EXISTS (SELECT 1 FROM pg_attribute x WHERE x.attrelid = c.conrelid AND x.attname = 'organization_id' AND NOT x.attisdropped)
      AND EXISTS (SELECT 1 FROM pg_attribute y WHERE y.attrelid = c.confrelid AND y.attname = 'organization_id' AND NOT y.attisdropped)
  LOOP
    trigger_name := left('zz_same_org_' || edge.child_column, 63);
    IF EXISTS (SELECT 1 FROM pg_trigger WHERE tgrelid = edge.child AND tgname = trigger_name AND NOT tgisinternal) THEN
      CONTINUE;
    END IF;
    EXECUTE format(
      'CREATE TRIGGER %I BEFORE INSERT OR UPDATE OF %I, organization_id ON %s FOR EACH ROW EXECUTE FUNCTION public.enforce_same_organization(%L, %L, %L, %L)',
      trigger_name, edge.child_column, edge.child, edge.parent_name, edge.parent_column, edge.child_column, edge.column_type);
    created := created + 1;
  END LOOP;
  RETURN created;
END;
$$;
REVOKE ALL ON FUNCTION public.guard_same_organization_references() FROM PUBLIC, anon, authenticated;

SELECT public.guard_same_organization_references();
