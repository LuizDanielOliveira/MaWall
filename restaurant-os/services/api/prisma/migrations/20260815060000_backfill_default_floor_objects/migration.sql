-- Reparo de dados: plantas ATIVAS nascidas sem FloorObject (kit incompleto do
-- provisionamento super-admin, corrigido em default-floor-map.ts na mesma
-- onda).
--
-- Ate esta onda, `seedDefaultFloorMap` gravava a geometria do salao apenas no
-- JSON legado `FloorMap.data` (objects/fixedObjects) e NAO criava nenhuma
-- linha de FloorObject: a conta nova abria a planta pelo fallback legado das
-- telas, mas nao tinha a forma que toda conta nova deve ter (a mesma do
-- gabarito demo — cada mesa com seu FloorObject vinculado por tableId, mais
-- os objetos fixos). Nenhum caminho de producao materializa essas linhas sem
-- uma gravacao manual do editor, entao o reparo e feito uma unica vez, aqui —
-- a onda de deploy conserta sozinha os tenants ja provisionados.
--
-- Escopo cirurgico, deliberadamente:
--   * so mapas ATIVOS cujo mapa nao tem NENHUM FloorObject (o kit incompleto);
--     um mapa com qualquer linha ja foi tocado pelo editor e e mantido;
--   * so entradas legadas com geometria numerica completa e tipo canonico;
--     entrada de mesa so materializa quando o `tableCode` casa com uma mesa
--     REAL da mesma filial — entrada sem mesa nao inventa vinculo;
--   * um unico INSERT: o guard NOT EXISTS e avaliado no snapshot pre-statement,
--     entao mesas e objetos fixos do MESMO mapa entram juntos.
--
-- Idempotente por construcao: apos o primeiro INSERT o mapa passa a ter
-- FloorObject e o guard NOT EXISTS exclui o mapa de qualquer re-execucao.
-- Provado (incompleto -> completo, completo intocado, escopo e idempotencia)
-- em src/database/default-floor-objects-backfill.integration.spec.ts, que
-- executa este arquivo verbatim.

SET lock_timeout = '5s';
SET statement_timeout = '15min';

INSERT INTO "FloorObject" (
  "id", "tenantId", "branchId", "floorMapId", "tableId", "type", "label",
  "x", "y", "width", "height", "rotation", "zIndex", "locked", "metadata",
  "createdAt", "updatedAt"
)
SELECT
  gen_random_uuid()::text,
  candidate."tenantId",
  candidate."branchId",
  candidate."floorMapId",
  candidate."tableId",
  candidate."type",
  candidate."label",
  candidate."x",
  candidate."y",
  candidate."width",
  candidate."height",
  0,
  candidate."zIndex",
  false,
  candidate."metadata",
  NOW(),
  NOW()
FROM (
  -- Mesas do JSON legado, vinculadas a mesa REAL da filial pelo codigo.
  SELECT DISTINCT ON (rt."id")
    fm."tenantId",
    fm."branchId",
    fm."id"                              AS "floorMapId",
    rt."id"                              AS "tableId",
    'table'                              AS "type",
    'Mesa ' || rt."code"                 AS "label",
    (entry.value->>'x')::numeric         AS "x",
    (entry.value->>'y')::numeric         AS "y",
    (entry.value->>'width')::numeric     AS "width",
    (entry.value->>'height')::numeric    AS "height",
    10                                   AS "zIndex",
    jsonb_build_object(
      'shape', COALESCE(entry.value->>'shape', 'round'),
      'capacity', rt."capacity"
    )                                    AS "metadata"
  FROM "FloorMap" fm
  CROSS JOIN LATERAL jsonb_array_elements(fm."data"->'objects') AS entry(value)
  JOIN "RestaurantTable" rt
    ON rt."tenantId" = fm."tenantId"
   AND rt."branchId" = fm."branchId"
   AND rt."code" = entry.value->>'tableCode'
  WHERE fm."isActive" = true
    AND jsonb_typeof(fm."data"->'objects') = 'array'
    AND entry.value->>'type' = 'table'
    AND entry.value->>'x'      ~ '^-?[0-9]+(\.[0-9]+)?$'
    AND entry.value->>'y'      ~ '^-?[0-9]+(\.[0-9]+)?$'
    AND entry.value->>'width'  ~ '^[0-9]+(\.[0-9]+)?$'
    AND entry.value->>'height' ~ '^[0-9]+(\.[0-9]+)?$'
    AND NOT EXISTS (
      SELECT 1 FROM "FloorObject" fo WHERE fo."floorMapId" = fm."id"
    )

  UNION ALL

  -- Objetos fixos do JSON legado (bar, cozinha, entrada, ...), tipos canonicos.
  SELECT
    fm."tenantId",
    fm."branchId",
    fm."id"                              AS "floorMapId",
    NULL                                 AS "tableId",
    fixed.value->>'type'                 AS "type",
    fixed.value->>'label'                AS "label",
    (fixed.value->>'x')::numeric         AS "x",
    (fixed.value->>'y')::numeric         AS "y",
    (fixed.value->>'width')::numeric     AS "width",
    (fixed.value->>'height')::numeric    AS "height",
    2                                    AS "zIndex",
    NULL::jsonb                          AS "metadata"
  FROM "FloorMap" fm
  CROSS JOIN LATERAL jsonb_array_elements(fm."data"->'fixedObjects') AS fixed(value)
  WHERE fm."isActive" = true
    AND jsonb_typeof(fm."data"->'fixedObjects') = 'array'
    AND fixed.value->>'type' IN (
      'area', 'bar', 'bathroom', 'cashier', 'decoration', 'divider', 'door',
      'entrance', 'kitchen', 'pass', 'pillar', 'plant', 'reception', 'sofa',
      'text', 'waiting_area', 'wall', 'window'
    )
    AND fixed.value->>'x'      ~ '^-?[0-9]+(\.[0-9]+)?$'
    AND fixed.value->>'y'      ~ '^-?[0-9]+(\.[0-9]+)?$'
    AND fixed.value->>'width'  ~ '^[0-9]+(\.[0-9]+)?$'
    AND fixed.value->>'height' ~ '^[0-9]+(\.[0-9]+)?$'
    AND NOT EXISTS (
      SELECT 1 FROM "FloorObject" fo WHERE fo."floorMapId" = fm."id"
    )
) AS candidate;
