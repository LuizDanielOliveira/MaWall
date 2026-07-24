import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const appShellSource = readFileSync(
  new URL("../components/layout/AppShell.tsx", import.meta.url),
  "utf8",
);
const alertsBellSource = readFileSync(
  new URL("../components/alerts/AlertsBell.tsx", import.meta.url),
  "utf8",
);
const salonViewSource = readFileSync(
  new URL("../components/floor-map/SalonView.tsx", import.meta.url),
  "utf8",
);
const salonLiveSceneSource = readFileSync(
  new URL("../components/floor-map/SalonLiveScene.tsx", import.meta.url),
  "utf8",
);
const floorSceneStateSource = readFileSync(
  new URL("../components/floor-map/floor-scene-state.ts", import.meta.url),
  "utf8",
);
const floorV2StylesSource = readFileSync(
  new URL("../features/floor/floor-v2.css", import.meta.url),
  "utf8",
);
const shellStylesSource = readFileSync(
  new URL("../features/shell/operations-shell-v2.css", import.meta.url),
  "utf8",
);
const commandPaletteSource = readFileSync(
  new URL("../components/layout/CommandPalette.tsx", import.meta.url),
  "utf8",
);
const liveShiftChipSource = readFileSync(
  new URL("../components/layout/LiveShiftChip.tsx", import.meta.url),
  "utf8",
);

function cssBlock(source, selector) {
  const selectorIndex = source.indexOf(selector);
  assert.notEqual(selectorIndex, -1, `CSS selector not found: ${selector}`);
  const openBrace = source.indexOf("{", selectorIndex + selector.length);
  assert.notEqual(openBrace, -1, `CSS block not found: ${selector}`);

  let depth = 1;
  for (let index = openBrace + 1; index < source.length; index += 1) {
    if (source[index] === "{") depth += 1;
    if (source[index] === "}") depth -= 1;
    if (depth === 0) return source.slice(openBrace + 1, index);
  }

  assert.fail(`Unclosed CSS block: ${selector}`);
}

test("mobile bottom bar replaces the drawer and background locks under modal surfaces", () => {
  // Mobile = barra inferior (5 slots), sem drawer vertical.
  assert.match(appShellSource, /window\.matchMedia\("\(max-width: 760px\)"\)/);
  assert.match(appShellSource, /className="ros-bottom-bar"/);
  assert.match(
    appShellSource,
    /\{isMobile && \(\s*<nav\s+className="ros-bottom-bar"/,
  );
  const bottomBar = cssBlock(shellStylesSource, ".ros-nav-v3 .ros-bottom-bar");
  assert.match(bottomBar, /position:\s*fixed/);
  assert.match(bottomBar, /grid-template-columns:\s*repeat\(5,/);
  assert.match(bottomBar, /safe-area-inset-bottom/);

  // Superfícies modais (palette/central) tiram o fundo da árvore de a11y.
  assert.match(
    appShellSource,
    /const backgroundBlocked = paletteOpen \|\| modulesOpen/,
  );
  assert.equal(
    appShellSource.match(/inert=\{backgroundBlocked \? true : undefined\}/g)
      ?.length,
    5,
    "skip link, rail, main, Sinapse FAB and bottom bar must become inert",
  );
  assert.equal(
    appShellSource.match(
      /aria-hidden=\{backgroundBlocked \? true : undefined\}/g,
    )?.length,
    4,
    "inert background regions (except the rail landmark) also leave the a11y tree",
  );

  // Flyout e central compartilham o lock composável de scroll do body.
  assert.match(appShellSource, /import \{ acquireBodyScrollLock \}/);
  assert.equal(
    appShellSource.match(/= acquireBodyScrollLock\(\)/g)?.length,
    2,
    "flyout and modules center must share the composable lock",
  );
  assert.doesNotMatch(appShellSource, /setAttribute\("inert"/);
  assert.doesNotMatch(
    appShellSource,
    /document\.body\.style\.(?:overflow|overscrollBehavior)\s*=/,
  );
});

test("global command palette traps focus and supports keyboard result navigation", () => {
  // A busca agora é um componente real (CommandPalette) com padrão combobox.
  assert.match(commandPaletteSource, /aria-modal="true"/);
  assert.match(commandPaletteSource, /role="combobox"/);
  assert.match(commandPaletteSource, /aria-activedescendant=/);
  assert.match(commandPaletteSource, /role="option"/);
  assert.match(commandPaletteSource, /case "ArrowDown":/);
  assert.match(commandPaletteSource, /case "Home":/);
  assert.match(commandPaletteSource, /case "End":/);
  assert.match(commandPaletteSource, /event\.key === "Escape"/);
  assert.match(
    commandPaletteSource,
    /const releaseBodyScrollLock = acquireBodyScrollLock\(\)/,
  );
  // O shell abre a palette por Ctrl/Cmd+K e por "/" fora de campos de texto.
  assert.match(appShellSource, /event\.key\.toLowerCase\(\) === "k"/);
  assert.match(appShellSource, /event\.key === "\/"/);
  assert.match(appShellSource, /<CommandPalette/);
});

test("salon map exposes bounded zoom, fit and keyboard-safe navigation", () => {
  // 0.7 = zoom inicial padrão pedido pelo dono (70%), ainda bounded.
  assert.match(floorSceneStateSource, /FLOOR_CAMERA_MIN_ZOOM = 0\.7/);
  assert.match(floorSceneStateSource, /FLOOR_CAMERA_MAX_ZOOM = 2\.4/);
  assert.match(
    floorSceneStateSource,
    /case "select":[\s\S]+camera: state\.camera/,
  );
  assert.match(
    salonLiveSceneSource,
    /aria-label=\{t\("floor\.scene\.cameraAria"\)\}/,
  );
  assert.match(
    salonLiveSceneSource,
    /aria-label=\{t\("floor\.scene\.zoomAria",/,
  );
  assert.match(salonLiveSceneSource, /\{t\("floor\.scene\.fit"\)\}/);
  assert.match(
    salonLiveSceneSource,
    /aria-label=\{t\("floor\.scene\.viewportAria"\)\}/,
  );
  assert.match(salonLiveSceneSource, /tabIndex=\{0\}/);
  assert.match(salonLiveSceneSource, /!event\.ctrlKey && !event\.metaKey/);
  assert.match(
    salonLiveSceneSource,
    /event\.key === "\+" \|\| event\.key === "="/,
  );
  assert.match(salonLiveSceneSource, /event\.key === "-"/);
  assert.match(
    salonLiveSceneSource,
    /event\.key === "0" \|\| event\.key === "Home"/,
  );
  assert.match(
    salonLiveSceneSource,
    /target\.closest\("\[data-floor-table-id\], button, a"\)/,
  );
  assert.doesNotMatch(salonLiveSceneSource, /new ResizeObserver/);
  assert.match(salonLiveSceneSource, /focus\(\{ preventScroll: true \}\)/);
  assert.match(salonLiveSceneSource, /data-floor-inspector-close/);
  assert.match(floorV2StylesSource, /\.salon-live-viewport:focus-visible/);
  assert.doesNotMatch(salonViewSource, /selectTableWithoutMovingMap/);
});

test("alerts trigger and controlled popup expose the same popup role", () => {
  const triggerRole = alertsBellSource.match(/aria-haspopup="([^"]+)"/)?.[1];
  const popupRole = alertsBellSource.match(
    /className="alr-dropdown"\s+role="([^"]+)"/,
  )?.[1];

  assert.equal(triggerRole, "dialog");
  assert.equal(popupRole, triggerRole);
  assert.match(
    alertsBellSource,
    /aria-controls=\{open \? dropdownId : undefined\}/,
  );
  assert.match(alertsBellSource, /aria-labelledby=\{dropdownTitleId\}/);
  assert.match(alertsBellSource, /<strong id=\{dropdownTitleId\}>/);
});

test("manual sync lives inside the live chip; the permanent refresh button is gone", () => {
  // O botão "Atualizar" permanente saiu da navbar: a sincronização manual
  // vive no popover do chip AO VIVO, com spinner apenas durante a operação.
  assert.doesNotMatch(appShellSource, /topbar-refresh/);
  assert.doesNotMatch(appShellSource, /RealtimeStatus/);
  assert.match(appShellSource, /<LiveShiftChip/);
  assert.match(appShellSource, /onSyncNow=\{\(\) => onRefresh\?\.\(\)\}/);
  assert.match(liveShiftChipSource, /onSyncNow: \(\) => Promise<void> \| void/);
  assert.match(liveShiftChipSource, /if \(syncBusy\) return;/);
  assert.match(
    liveShiftChipSource,
    /className=\{syncBusy \? "is-spinning" : undefined\}/,
  );
  // O ponto de conexão nunca pulsa em loop no estado conectado: a onda de
  // evento novo é one-shot e removida no onAnimationEnd.
  assert.match(liveShiftChipSource, /onAnimationEnd=/);
  assert.match(
    liveShiftChipSource,
    /wave\.active \? "lsc-dot is-wave" : "lsc-dot"/,
  );
});
