import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import ts from "typescript";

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
const floorCameraSource = readFileSync(
  new URL("../components/floor-map/floor-camera.ts", import.meta.url),
  "utf8",
);
const useFloorCameraSource = readFileSync(
  new URL("../components/floor-map/use-floor-camera.ts", import.meta.url),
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
const liveShiftDetailsSource = readFileSync(new URL("../components/layout/LiveShiftDetails.tsx", import.meta.url), "utf8");

// Parse opening tags so callbacks and template expressions cannot make a
// selector's assertion accidentally inspect a neighbouring JSX element.
const appShellAst = ts.createSourceFile(
  "AppShell.tsx", appShellSource, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX,
);

function shellRegion(classToken) {
  const matches = [];
  const visit = (node) => {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const className = node.attributes.properties.find(
        (prop) => ts.isJsxAttribute(prop) && prop.name.getText(appShellAst) === "className",
      )?.initializer;
      const value = className && ts.isJsxExpression(className) ? className.expression : className;
      const prefix = value && ts.isTemplateExpression(value) ? value.head.text
        : value && ts.isStringLiteralLike(value) ? value.text : "";
      if (prefix.split(/\s+/).includes(classToken)) matches.push(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(appShellAst);
  assert.equal(matches.length, 1, "expected one shell region: ." + classToken);
  return new Map(matches[0].attributes.properties.filter(ts.isJsxAttribute).map(
    (prop) => [prop.name.getText(appShellAst), prop.initializer?.getText(appShellAst)],
  ));
}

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

  // Todas as superfícies modais, inclusive Help, tiram o fundo da árvore.
  assert.match(
    appShellSource,
    /const effectiveHelpOpen\s*=\s*helpEnabled\s*&&\s*helpOpen/,
  );
  assert.match(
    appShellSource,
    /const backgroundBlocked\s*=\s*paletteOpen\s*\|\|\s*modulesOpen\s*\|\|\s*flyoutOpen\s*\|\|\s*effectiveHelpOpen/,
  );
  assert.match(
    appShellSource,
    /const shellBlocked\s*=\s*backgroundBlocked\s*\|\|\s*menuPanelBlocked/,
  );
  // The menu editor is inside main: its own lock must affect surrounding
  // controls, while a global modal must also block main itself.
  for (const [classToken, lock, hidden] of [
    ["ros-support-session-banner", "shellBlocked", false],
    ["skip-link", "shellBlocked", true],
    ["ros-rail", "shellBlocked", false],
    ["app-main", "backgroundBlocked", true],
    ["app-topbar", "shellBlocked", false],
    ["sinapse-fab", "shellBlocked", true],
    ["ros-bottom-bar", "shellBlocked", true],
  ]) {
    const region = shellRegion(classToken);
    const expression = new RegExp("^\\{\\s*" + lock + "\\s*\\?\\s*true\\s*:\\s*undefined\\s*\\}$");
    assert.match(region.get("inert") ?? "", expression, "." + classToken + " must become inert");
    if (hidden) {
      assert.match(region.get("aria-hidden") ?? "", expression, "." + classToken + " must also leave the a11y tree");
    }
  }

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
  // A camera nasce do fit-to-content medido, sem zoom inicial fixo.
  assert.match(floorCameraSource, /FLOOR_CAMERA_MIN_ZOOM = 0\.18/);
  assert.match(floorCameraSource, /FLOOR_CAMERA_MAX_ZOOM = 4/);
  assert.match(floorCameraSource, /FLOOR_CAMERA_FIT_RATIO = 0\.88/);
  assert.match(
    useFloorCameraSource,
    /fitFloorCamera\(\{[\s\S]+content:\s*contentBounds,[\s\S]+viewport,[\s\S]+insets:\s*safeInsets/,
  );
  assert.match(useFloorCameraSource, /new ResizeObserver\(queueMeasure\)/);
  assert.match(
    useFloorCameraSource,
    /frame = window\.requestAnimationFrame\(measure\)/,
  );
  assert.match(salonLiveSceneSource, /useFloorCamera\(\{/);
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
  assert.match(salonLiveSceneSource, /!event\.ctrlKey\s*&&\s*!event\.metaKey/);
  assert.match(
    salonLiveSceneSource,
    /event\.key === "\+" \|\| event\.key === "="/,
  );
  assert.match(salonLiveSceneSource, /event\.key === "-"/);
  assert.match(
    salonLiveSceneSource,
    /event\.key === "0"\s*\|\|\s*event\.key === "Home"\s*\|\|\s*event\.key\.toLowerCase\(\) === "f"/,
  );
  assert.match(
    salonLiveSceneSource,
    /target\.closest\("\[data-floor-table-id\], button, a"\)/,
  );
  assert.match(salonLiveSceneSource, /focus\(\{ preventScroll: true \}\)/);
  assert.match(salonLiveSceneSource, /data-floor-inspector-close/);
  assert.match(floorV2StylesSource, /\.salon-live-viewport:focus-visible/);
  assert.ok(
    useFloorCameraSource.indexOf("if (input.selectedBounds)") <
      useFloorCameraSource.indexOf("if (!manuallyAdjustedRef.current)"),
    "selection must use minimum visibility translation before any full fit",
  );
  assert.match(
    floorV2StylesSource,
    /@media \(max-width:\s*899px\)[\s\S]*?\.salon-page\.ros-floor-v3 \.salon-table-drawer\s*\{[\s\S]*?position:\s*static/,
  );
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
    liveShiftDetailsSource,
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
