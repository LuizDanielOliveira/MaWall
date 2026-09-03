import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const read = (path) => readFile(new URL(path, import.meta.url), "utf8");

const [floorSection, canvas, salon, shell, dashboard, remoteGroup] =
  await Promise.all([
    read("../features/floor/FloorSection.tsx"),
    read("../components/floor-map/FloorMapCanvas.tsx"),
    // O plano espacial saiu do componente em 03/09/2026 (`salon-spatial-plan.ts`);
    // o contrato le os dois, porque a propriedade e a mesma.
    Promise.all([
      read("../components/floor-map/SalonView.tsx"),
      read("../components/floor-map/salon-spatial-plan.ts"),
    ]).then((parts) => parts.join("\n")),
    read("../components/layout/AppShell.tsx"),
    read("../pages/OperationalDashboard.tsx"),
    read("../components/remote-data/RemoteDataGroup.tsx"),
  ]);

test("one active-map query owns HTTP classification for Floor, Canvas and Salon", () => {
  assert.match(floorSection, /queryKey: \["floor-map", "active"\]/);
  assert.match(
    floorSection,
    /parseActiveFloorMap\(await api\.activeFloorMap\(token as string\)\)/,
  );
  assert.match(floorSection, /retry: false/);
  assert.match(floorSection, /deriveFloorMapAuthorityState\(\{/);
  assert.match(floorSection, /staleAfterMs: 2 \* 60_000/);
  // Caso do print de 14/08/2026: sem cadencia garantida MENOR que a janela de
  // 2min, dataUpdatedAt envelhecia alem dela e "stale-refetch" (comandos
  // bloqueados) ficava permanente no salao. W/2 com pausa em aba oculta.
  assert.match(
    floorSection,
    /queryKey: \["floor-map", "active"\][\s\S]*?refetchInterval: 60_000,\s*refetchIntervalInBackground: false/,
  );
  assert.doesNotMatch(canvas, /queryKey: \["floor-map", "active"\]/);
  assert.doesNotMatch(salon, /queryKey: \["floor-map", "active"\]/);
  for (const child of [canvas, salon]) {
    assert.match(child, /activeMapAuthority: FloorMapAuthorityState/);
    assert.match(child, /surface="(?:floor-map-editor|salon-floor-map)"/);
    assert.match(child, /blockInteractionWhenStale/);
  }
});

test("floor-map creation and dependent writes stay behind known authority", () => {
  assert.match(
    floorSection,
    /if \(!token \|\| !canEditMap \|\| !canCreateFloorMap\(activeMapAuthority\)\) return;/,
  );
  assert.match(
    floorSection,
    /seedDefaultFloorMap\(token\)[\s\S]*queryClient\.setQueryData\(\["floor-map", "active"\], seededMap\)/,
  );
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

test("RemoteDataGroup and AppShell preserve independent sources", () => {
  assert.match(remoteGroup, /layout\?: "nested" \| "parallel"/);
  assert.match(remoteGroup, /sources\.map\(\(source\) =>/);
  assert.match(remoteGroup, /key=\{source\.surface\}/);
  assert.match(remoteGroup, /for \(let index = sources\.length - 1/);
  assert.match(shell, /aggregateRemoteDataSources\(\s*dataSources/);
  assert.match(dashboard, /dataSources=\{activeRemoteSources\}/);
  assert.match(
    dashboard,
    /activeSection === "floor"[\s\S]*tablesRemoteState[\s\S]*reportedRemoteSources\.sources/,
  );
});
