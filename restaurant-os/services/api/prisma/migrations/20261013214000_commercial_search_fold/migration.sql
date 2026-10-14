-- No extension dependency and no mutable application dual-write. Existing rows
-- are computed by PostgreSQL; legacy writers keep the generated values fresh.
-- STORED columns rewrite these four tables: schedule the migration with a
-- lock/statement budget appropriate to their measured production cardinality.
BEGIN;
SET LOCAL lock_timeout = '5s';
SET LOCAL statement_timeout = '60s';
CREATE FUNCTION mawall_search_fold(value text) RETURNS text
LANGUAGE sql IMMUTABLE PARALLEL SAFE RETURNS NULL ON NULL INPUT AS $$
  SELECT translate(lower(normalize(value, NFC)),
    'àáâãäåèéêëìíîïòóôõöùúûüçñ',
    'aaaaaaeeeeiiiiooooouuuucn')
$$;

ALTER TABLE "Product" ADD COLUMN "searchFolded" text GENERATED ALWAYS AS
  (mawall_search_fold("name" || E'\n' || COALESCE("description", '') || E'\n' || COALESCE("sku", ''))) STORED NOT NULL;
ALTER TABLE "Category" ADD COLUMN "searchFolded" text GENERATED ALWAYS AS (mawall_search_fold("name")) STORED NOT NULL;
ALTER TABLE "KitchenStation" ADD COLUMN "searchFolded" text GENERATED ALWAYS AS (mawall_search_fold("name")) STORED NOT NULL;
ALTER TABLE "Customer" ADD COLUMN "searchFolded" text GENERATED ALWAYS AS
  (mawall_search_fold("name" || E'\n' || COALESCE("email", ''))) STORED NOT NULL;
ALTER TABLE "Customer" ADD COLUMN "searchPhone" text GENERATED ALWAYS AS
  (regexp_replace(COALESCE("phone", ''), '[^0-9]', '', 'g')) STORED NOT NULL;
COMMIT;
