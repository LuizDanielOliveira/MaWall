import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const appSource = readFileSync(
  new URL("../app/App.tsx", import.meta.url),
  "utf8",
);
const bootSource = readFileSync(
  new URL("../components/boot/RestaurantBootScreen.tsx", import.meta.url),
  "utf8",
);
const bootStyles = readFileSync(
  new URL("../components/boot/restaurant-boot-screen.css", import.meta.url),
  "utf8",
);
const appShellSource = readFileSync(
  new URL("../components/layout/AppShell.tsx", import.meta.url),
  "utf8",
);
const shellStyles = readFileSync(
  new URL("../features/shell/operations-shell-v2.css", import.meta.url),
  "utf8",
);

function cssBlock(source, selector) {
  const selectorIndex = source.indexOf(`${selector} {`);
  assert.notEqual(selectorIndex, -1, `CSS selector not found: ${selector}`);
  const openBrace = source.indexOf("{", selectorIndex + selector.length);

  let depth = 1;
  for (let index = openBrace + 1; index < source.length; index += 1) {
    if (source[index] === "{") depth += 1;
    if (source[index] === "}") depth -= 1;
    if (depth === 0) return source.slice(openBrace + 1, index);
  }

  assert.fail(`Unclosed CSS block: ${selector}`);
}

test("application boot owns the viewport and no longer mounts the legacy spinner card", () => {
  const bootScreen = cssBlock(bootStyles, ".ros-boot-screen");

  assert.match(appSource, /RestaurantBootScreen/);
  assert.doesNotMatch(
    appSource,
    /boot-card|boot-spinner|Carregando Restaurant OS/,
  );
  assert.match(
    appSource,
    /fallback=\{<RestaurantBootScreen routePath=\{routePath\} \/>\}/,
  );
  assert.match(appSource, /phase="session"/);
  assert.doesNotMatch(appSource, /phase="redirect"|isWaiterOnly/);
  assert.match(bootScreen, /position:\s*fixed/);
  assert.match(bootScreen, /height:\s*100dvh/);
  assert.match(bootScreen, /overflow:\s*hidden/);
  assert.match(bootScreen, /contain:\s*strict/);
  assert.match(bootStyles, /@media \(prefers-reduced-motion:\s*reduce\)/);
});

test("boot copy follows operational routes while preserving one stable geometry", () => {
  assert.match(bootSource, /path\.startsWith\("\/app\/floor"\)/);
  assert.match(bootSource, /path\.startsWith\("\/app\/kitchen"\)/);
  assert.match(bootSource, /path\.startsWith\("\/app\/delivery"\)/);
  assert.match(bootSource, /data-boot-phase=\{phase\}/);
  assert.match(bootSource, /role="status"/);
  assert.match(bootSource, /aria-live="polite"/);
  assert.equal(
    (bootSource.match(/ros-boot-station ros-boot-station-/g) ?? []).length,
    4,
    "the Restaurant OS mark must animate its four coordinated stations",
  );
});

test("rail keeps the active destination visible and exposes every route through the modules center", () => {
  const railCenter = cssBlock(shellStyles, ".ros-nav-v3 .ros-rail-center");

  // A rota ativa nunca some do rail: se não está em fixados∪AGORA, entra.
  assert.match(appShellSource, /const railHasActive = useMemo/);
  assert.match(appShellSource, /\{!railHasActive && railLink\(activeItem/);
  // Nunca dois ativos: um único activeSection alimenta todos os is-active.
  assert.match(appShellSource, /section\.id === activeSection/);
  assert.doesNotMatch(appShellSource, /is-active is-active/);

  // A central expõe todas as rotas visíveis por grupo (Agora/Atender/Gerir/Evoluir).
  assert.match(appShellSource, /data-modules="trigger"/);
  assert.match(appShellSource, /data-modules="panel"/);
  assert.match(appShellSource, /aria-controls="ros-modules-center"/);
  assert.match(
    appShellSource,
    /NAV_GROUPS\.map[\s\S]+groupedSections\[group\.id\][\s\S]+moduleCard\(section\)/,
  );
  assert.match(appShellSource, /dashboardSectionPath\(section\.id\)/);
  assert.match(railCenter, /overflow:\s*visible/);
  assert.doesNotMatch(railCenter, /overflow-y:\s*(?:auto|scroll)/);
  assert.match(
    shellStyles,
    /\.ros-nav-v3 \.ros-rail-foot \{\s*padding-top:\s*8px/,
  );

  // Fixados: no máximo 6, persistidos por usuário, respeitando permissões.
  assert.match(appShellSource, /const MAX_PINS = 6/);
  assert.match(appShellSource, /ros-nav-pins:\$\{storageScope\}/);
  assert.match(
    appShellSource,
    /pins\.filter\(\(id\) => visibleIds\.has\(id\)\)/,
  );
});

test("modules center owns initial focus and restores it without fighting route navigation", () => {
  assert.match(
    appShellSource,
    /const modulesCloseRef = useRef<HTMLButtonElement \| null>\(null\)/,
  );
  assert.match(
    appShellSource,
    /modulesCloseRef\.current\?\.focus\(\{ preventScroll: true \}\)/,
  );
  assert.match(
    appShellSource,
    /const closeModules = useCallback\(\(\) => \{[\s\S]*?modulesOpenerRef\.current;[\s\S]*?setModulesOpen\(false\);[\s\S]*?restoreFocusAfterOverlayClose\(opener\)/,
  );
  assert.match(
    appShellSource,
    /function restoreFocusAfterOverlayClose[\s\S]*?window\.requestAnimationFrame/,
  );
  assert.match(appShellSource, /ref=\{modulesCloseRef\}/);
  // Selecionar uma rota fecha todas as superfícies antes de navegar.
  assert.match(
    appShellSource,
    /setFlyoutOpen\(false\);\s*setModulesOpen\(false\);\s*setUserMenuOpen\(false\);\s*onSectionChange\(section\)/,
  );
  // Escolhida NA CENTRAL (rodada 3, 04/10/2026): a central some no toque
  // (`data-leaving`) e fecha de verdade — o `inert` do fundo saindo, caro de
  // recalcular — na transicao que traz a tela, antes de navegar; o foco vai
  // ao conteudo quando o `inert` sai, nunca a um no ainda `inert`.
  assert.match(
    appShellSource,
    /setFlyoutOpen\(false\);\s*setModulesLeaving\(true\);\s*setUserMenuOpen\(false\);\s*focusMainAfterModulesRef\.current = true;\s*startTransition\(\(\) => \{\s*setModulesOpen\(false\);\s*setModulesLeaving\(false\);\s*\}\);\s*onSectionChange\(section\)/,
  );
  assert.match(
    appShellSource,
    /if \(modulesOpen \|\| !focusMainAfterModulesRef\.current\) return;\s*focusMainAfterModulesRef\.current = false;\s*mainRef\.current\?\.focus\(\{ preventScroll: true \}\)/,
  );
  assert.match(appShellSource, /data-leaving=\{modulesLeaving \? "true" : undefined\}/);
  assert.match(
    shellStyles,
    /\.ros-nav-v3 \.ros-modules-backdrop\[data-leaving="true"\] \{\s*display: none;/,
  );
});
