import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

/*
 * O que sobrou do contrato da autoridade do mapa ativo (auditoria de testes,
 * item 12, fase 2, continuacao): a costura DENTRO do editor (FloorMapCanvas,
 * 5,6 mil linhas), do salao (SalonView + plano espacial, 3,9 mil linhas), do
 * AppShell e do OperationalDashboard. Montar qualquer um deles para afirmar
 * "nao abre consulta propria", "escreve so depois de ensureActiveMap" ou
 * "agrega as fontes" pede a cena inteira (canvas, 3D, sockets) — fora de
 * proporcao para o que se afirma; as funcoes puras que eles chamam ja sao
 * executadas em `floor-map-authority.test`.
 *
 * O resto virou execucao: `floor-map-authority-ui.behavior` monta o
 * `FloorSection` real (uma consulta, sem retry, 60 s so com a aba visivel,
 * janela de 2 min; so o 404 confirmado oferece criar, e so a quem edita;
 * criado, o cache ja diz que existe; salao e editor recebem a mesma
 * autoridade e o mesmo refetch) e o `RemoteDataGroup` real (paralelo e
 * aninhado).
 */
const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

const [canvas, salon, shell, dashboard] = await Promise.all([
  read("../components/floor-map/FloorMapCanvas.tsx"),
  // O plano espacial saiu do componente em 03/09/2026 (`salon-spatial-plan.ts`);
  // o contrato le os dois, porque a propriedade e a mesma.
  Promise.all([
    read("../components/floor-map/SalonView.tsx"),
    read("../components/floor-map/salon-spatial-plan.ts"),
  ]).then((parts) => parts.join("\n")),
  read("../components/layout/AppShell.tsx"),
  read("../pages/OperationalDashboard.tsx"),
]);

test("Canvas and Salon consume the section's active-map authority instead of owning one", () => {
  assert.doesNotMatch(canvas, /queryKey: \["floor-map", "active"\]/);
  assert.doesNotMatch(salon, /queryKey: \["floor-map", "active"\]/);
  for (const child of [canvas, salon]) {
    assert.match(child, /activeMapAuthority: FloorMapAuthorityState/);
    assert.match(child, /surface="(?:floor-map-editor|salon-floor-map)"/);
    assert.match(child, /blockInteractionWhenStale/);
  }
});

test("editor writes stay behind known authority", () => {
  assert.match(canvas, /return resolveWritableFloorMap\(\{/);
  assert.match(canvas, /state: activeMapAuthority/);
  assert.match(canvas, /if \(!canEdit\) \{[\s\S]*floor_map_edit_forbidden/);

  const createTable = canvas.slice(
    canvas.indexOf("async function handleCreateTable"),
    canvas.indexOf("async function handleDeleteSelectedTable"),
  );
  assert.match(
    createTable,
    /const map = await ensureActiveMap\(\);[\s\S]*await api\.createTable\([\s\S]*await api\.saveFloorMapLayout\(/,
  );

  const saveLayout = canvas.slice(
    canvas.indexOf("async function handleSaveLayout"),
    canvas.indexOf("function cancelEditing"),
  );
  assert.match(
    saveLayout,
    /const map = await ensureActiveMap\(\);[\s\S]*await api\.saveFloorMapLayout\(/,
  );
});

test("Salon never invents a normal map and gives auxiliary failures separate boundaries", () => {
  assert.match(
    salon,
    /function buildSalonSpatialPlan\(\s*tables: RestaurantTable\[],\s*activeMap: FloorMap,/,
  );
  assert.match(
    salon,
    /activeMap\s*\? buildSalonSpatialPlan\(sortedTables, activeMap, t\)\s*: EMPTY_SALON_SPATIAL_PLAN/,
  );
  assert.match(salon, /empty=\{[\s\S]*floor-empty-state/);
  assert.match(
    salon,
    /const mapDataVisible = Boolean\(\s*activeMap && isRemoteDataRenderable\(mapState\)/,
  );
  assert.match(
    salon,
    /const reservationRows = useMemo\([\s\S]+reservationsDataVisible[\s\S]+reservationsQuery\.data/,
  );
  assert.match(
    salon,
    /const waitlistRows = useMemo\([\s\S]+waitlistDataVisible[\s\S]+waitlistQuery\.data/,
  );
  assert.match(
    salon,
    /const reservationsAuthorityKnown = isRemoteAuthorityKnown\(reservationsState\)/,
  );
  assert.match(
    salon,
    /const waitlistAuthorityKnown = isRemoteAuthorityKnown\(waitlistState\)/,
  );
  assert.match(salon, /reservation_authority_unconfirmed/);
  assert.match(salon, /waitlist_authority_unconfirmed/);
  assert.match(
    salon,
    /const aiDataVisible = isRemoteDataRenderable\(aiState\)/,
  );
  assert.match(salon, /<RemoteDataGroup\s*layout="parallel"/);
  for (const surface of [
    "salon-reservations",
    "salon-waitlist",
    "salon-assistant",
  ]) {
    assert.match(salon, new RegExp(`surface: "${surface}"`));
  }
});

test("AppShell and the dashboard preserve independent sources", () => {
  assert.match(shell, /aggregateRemoteDataSources\(\s*dataSources/);
  assert.match(dashboard, /dataSources=\{activeRemoteSources\}/);
  assert.match(
    dashboard,
    /activeSection === "floor"[\s\S]*tablesRemoteState[\s\S]*reportedRemoteSources\.sources/,
  );
});
