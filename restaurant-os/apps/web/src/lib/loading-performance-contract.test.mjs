import assert from "node:assert/strict";
import { readFile as bytesDoArquivoAsync } from "node:fs/promises";
import test from "node:test";
import { webWorkboxPolicy } from "../../pwa-policy.mjs";

/*
 * CRLF NORMALIZADO NA LEITURA (29/08/2026). A arvore no Windows vem em CRLF
 * e os recortes deste contrato (indexOf/slice/regex com \n) sao escritos em
 * LF: sem isto ele reprova nesta maquina e passa no CI — o falso vermelho que
 * ensina a ignorar o CI. Mesma cura de
 * `platform-provisioning-contract.test.mjs`; nenhuma assercao muda.
 */
const readFile = async (alvo, opcoes) => {
  const bruto = await bytesDoArquivoAsync(alvo, opcoes);
  return typeof bruto === "string" ? bruto.replace(/\r\n/g, "\n") : bruto;
};

const read = (relativePath) =>
  readFile(new URL(relativePath, import.meta.url), "utf8");

const [
  indexHtml,
  themeBoot,
  bootStyles,
  loadingPanel,
  styles,
  theme,
  themeTransition,
  loginStyles,
  dashboard,
  shell,
  floorSection,
  brainCenter,
  vite,
] = await Promise.all([
  read("../../index.html"),
  read("../../public/theme-boot.js"),
  read("../components/boot/restaurant-boot-screen.css"),
  read("../pages/LoadingPanel.tsx"),
  read("../styles.css"),
  read("../design-system/v2/theme.ts"),
  read("../design-system/v2/theme-transition.css"),
  read("../login.css"),
  read("../pages/OperationalDashboard.tsx"),
  read("../components/layout/AppShell.tsx"),
  read("../features/floor/FloorSection.tsx"),
  read("../components/brain/BrainCenter.tsx"),
  read("../../vite.config.ts"),
]);

test("theme and a visible shell exist before the application module starts", () => {
  const themeScript = indexHtml.indexOf('src="/theme-boot.js"');
  const applicationModule = indexHtml.indexOf('src="/src/main.tsx"');

  assert.ok(themeScript >= 0 && applicationModule > themeScript);
  assert.match(indexHtml, /class="app-bootstrap"/);
  assert.match(indexHtml, /prefers-color-scheme:\s*dark/);
  assert.match(themeBoot, /localStorage\.getItem\(storageKey\)/);
  assert.match(themeBoot, /root\.dataset\.theme = resolved/);
  assert.match(themeBoot, /meta\[name="theme-color"\]/);
});

test("boot and route loading never inherit the legacy light panel", () => {
  assert.match(bootStyles, /\[data-theme="dark"\] \.ros-boot-screen/);
  assert.match(bootStyles, /background:\s*var\(--ros-boot-canvas\)/);
  assert.doesNotMatch(loadingPanel, /className="panel loading-panel"/);
  assert.match(loadingPanel, /className="route-loading"/);
  assert.match(loadingPanel, /role="status"/);
  assert.match(styles, /\.route-loading\s*\{[\s\S]*?color-mix/);
  assert.match(
    themeTransition,
    /html\[data-theme="dark"\] body,[\s\S]*html\[data-theme="dark"\] #root/,
  );
});

test("auth and theme view transitions own separate root snapshots", () => {
  assert.match(theme, /ros-theme-transition/);
  assert.match(
    themeTransition,
    /html\.ros-theme-transition::view-transition-old\(root\)/,
  );
  assert.match(
    themeTransition,
    /html\.ros-theme-transition::view-transition-new\(root\)/,
  );
  assert.match(
    loginStyles,
    /html\.ros-auth-transition::view-transition-old\(root\)/,
  );
  assert.match(
    loginStyles,
    /html\.ros-auth-transition::view-transition-new\(root\)/,
  );
  assert.doesNotMatch(themeTransition, /(?:^|\n)::view-transition-old\(root\)/);
  assert.doesNotMatch(loginStyles, /(?:^|\n)::view-transition-old\(root\)/);
});

test("navigation warms likely chunks and unrelated routes do not wait for tables", () => {
  assert.match(dashboard, /function warmSectionModule\([\s\S]*accessContext/);
  assert.match(
    dashboard,
    /!sectionAccessDecision\(section, accessContext\)\.allowed/,
  );
  assert.match(dashboard, /void loadSectionModule\(section, accessContext\)/);
  assert.match(dashboard, /warmSectionModule\(section, sectionAccessContext\)/);
  assert.match(dashboard, /requestIdleCallback/);
  assert.match(dashboard, /onSectionIntent=\{handleSectionIntent\}/);
  assert.match(
    dashboard,
    /activeSection === "floor" \|\| activeSection === "tables"/,
  );
  assert.match(shell, /scheduleSectionIntent\(section\.id\)/);
  assert.match(shell, /onPointerLeave=\{cancelSectionIntent\}/);
  assert.match(shell, /\}, 140\)/);
  assert.match(
    shell,
    /const CommandPalette = retryableLazyComponent\(loadCommandPalette\)/,
  );
  assert.match(shell, /loadCommandPalette\(\)\.then\(/);
  assert.match(shell, /\{paletteOpen && \(/);
  assert.doesNotMatch(shell, /<Suspense fallback=\{null\}>/);
  assert.match(shell, /className="ros-command-palette-loading"/);
  assert.match(shell, /paletteLoadState === "error" \? "alert" : "status"/);
  assert.match(shell, /setPaletteLoadState\("loading"\)/);
  assert.match(shell, /setPaletteLoadState\("error"\)/);
  assert.match(shell, /const cancelPendingPaletteLoad = useCallback/);
  assert.match(shell, /paletteLoadRequestRef\.current \+= 1/);
  assert.match(
    shell,
    /document\.addEventListener\("pointerdown", onPointer, true\)/,
  );
  assert.match(shell, /pendingPaletteQueryRef\.current \+= event\.key/);
  assert.match(shell, /document\.addEventListener\("paste", onPaste, true\)/);
  assert.match(shell, /useLayoutEffect\(\(\) => \{[\s\S]*paletteBufferRef/);
  assert.match(shell, /className="ros-command-palette-buffer"/);
  assert.match(shell, /event\.stopPropagation\(\)/);
  assert.match(shell, /if \(paletteBufferComposingRef\.current\)/);
  assert.match(shell, /onCompositionEnd=\{\(\) => \{/);
  assert.match(shell, /data-command-palette="trigger"/);
  assert.match(shell, /onClose=\{closePalette\}/);
  assert.match(shell, /initialTerm=\{pendingPaletteQueryRef\.current\}/);
  assert.match(shell, /suppressPaletteFocusRestoreRef\.current = true/);
  assert.match(
    shell,
    /cancelPendingPaletteLoad\(\);\s*modulesOpenerRef\.current = event\.currentTarget/,
  );
  assert.match(vite, /workbox: webWorkboxPolicy/);
  assert.ok(webWorkboxPolicy.globPatterns.includes("theme-boot.js"));
  assert.ok(webWorkboxPolicy.globPatterns.includes("assets/*.{js,css}"), "all lazy locales remain available after a deploy");
});

test("entering the floor editor keeps the operational map visible while its chunk loads", () => {
  assert.match(floorSection, /const loadFloorMapCanvas/);
  assert.match(floorSection, /void loadFloorMapCanvas\(\)\.catch/);
  assert.match(floorSection, /const \[editorPending, startEditorTransition\]/);
  assert.match(
    floorSection,
    /startEditorTransition\(\(\) => setEditingMap\(true\)\)/,
  );
  assert.match(floorSection, /aria-busy=\{editorPending\}/);
});

/*
 * O teste "abrir o grafo da Sinapse mantem a central visivel enquanto o chunk
 * carrega" saiu daqui em 10/08/2026: o grafo (universo operacional) foi
 * removido do produto, e com ele o carregamento sob demanda que o teste
 * media. Nao ha o que proteger quando nao ha tela.
 *
 * O teste abaixo sobreviveu duas reescritas porque a PROPRIEDADE nao mudou:
 * consulta secundaria nao roda para uma tela que ninguem abriu. O que mudou
 * duas vezes foi o gatilho — primeiro `deepDataRequested` (universo), depois
 * `activeTab` (as seis abas). Em 16/08/2026 as abas sairam junto com o painel
 * "IA operacional" e o gatilho passou a ser a GAVETA aberta.
 */
test("Sinapse defers secondary contracts until a drawer needs them", () => {
  assert.match(brainCenter, /const \[openDrawer, setOpenDrawer\]/);
  assert.match(brainCenter, /onDrawerChange=\{setOpenDrawer\}/);

  // Gatilhos mortos nao voltam pela porta dos fundos. Mira a CONSTRUCAO, nao a
  // palavra: os comentarios que registram as remocoes citam os nomes de
  // proposito, e reprovar por isso obrigaria a apagar a explicacao.
  assert.doesNotMatch(brainCenter, /const deepDataRequested/);
  assert.doesNotMatch(brainCenter, /const \[activeTab, setActiveTab\]/);

  // Cada gaveta paga so o que ela mostra.
  for (const drawer of [
    "audit",
    "menu",
    "summary",
    "benchmark",
    "diagnostics",
    "learnings",
    "autonomy",
  ]) {
    assert.match(brainCenter, new RegExp(`openDrawer === "${drawer}"`));
  }

  // O intervalo tambem e gateado: `enabled: false` para a busca, mas um
  // `refetchInterval` fixo volta a agendar assim que a gaveta abre e fecha.
  assert.match(
    brainCenter,
    /refetchInterval: openDrawer === "autonomy" \? 60_000 : false/,
  );
});
