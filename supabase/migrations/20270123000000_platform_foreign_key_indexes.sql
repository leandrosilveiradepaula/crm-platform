-- Adds a covering index to every foreign key in public that has none.
-- Speeds up joins and cascading deletes. Idempotent: only missing indexes are created.
DO $$
DECLARE
  fk record;
  index_name text;
BEGIN
  FOR fk IN
    SELECT c.conrelid, c.conname, c.conkey, cl.relname AS table_name
    FROM pg_catalog.pg_constraint c
    JOIN pg_catalog.pg_class cl ON cl.oid = c.conrelid
    JOIN pg_catalog.pg_namespace n ON n.oid = cl.relnamespace
    WHERE c.contype = 'f'
      AND n.nspname = 'public'
      AND cl.relkind IN ('r', 'p')
      AND NOT EXISTS (
        SELECT 1
        FROM pg_catalog.pg_index i
        WHERE i.indrelid = c.conrelid
          AND i.indisvalid
          AND i.indpred IS NULL
          AND (i.indkey::int2[])[0:pg_catalog.cardinality(c.conkey) - 1] OPERATOR(pg_catalog.=) c.conkey
      )
  LOOP
    index_name := pg_catalog.left('idx_fk_' || fk.table_name || '_' || fk.conname, 50)
      || '_' || pg_catalog.left(pg_catalog.md5(fk.conname), 8);
    EXECUTE pg_catalog.format(
      'CREATE INDEX IF NOT EXISTS %I ON public.%I (%s)',
      index_name,
      fk.table_name,
      (SELECT pg_catalog.string_agg(pg_catalog.quote_ident(a.attname), ', ' ORDER BY k.ord)
       FROM pg_catalog.unnest(fk.conkey) WITH ORDINALITY AS k(attnum, ord)
       JOIN pg_catalog.pg_attribute a ON a.attrelid = fk.conrelid AND a.attnum = k.attnum)
    );
  END LOOP;
END
$$;
